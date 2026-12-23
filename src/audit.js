/**
 * LogCheck audit engine.
 *
 * Pure, dependency-free rules that inspect Hevy workout history the way a QA
 * engineer inspects a test run: every finding carries evidence (the exact
 * numbers that triggered it) and a concrete suggestion. Nothing here writes
 * to Hevy; the engine only reads the data it is given.
 *
 * Data shapes follow the Hevy API:
 *   workout  { id, title, routine_id, start_time, end_time,
 *              exercises: [{ title, exercise_template_id,
 *                            sets: [{ index, type, weight_kg, reps, rpe,
 *                                     distance_meters, duration_seconds }] }] }
 *   routine  { id, title, folder_id, exercises: [...] }
 *   template { id, title, primary_muscle_group, secondary_muscle_groups }
 * Weights are always kilograms in the API, even if the account displays lb.
 *
 * Findings are grouped by rule + subject (exercise, routine or session
 * title) and severity: one card per group, carrying the occurrence count
 * and the most recent occurrence's evidence.
 *
 * @typedef {{severity: 'fail'|'warn'|'info', rule: string, title: string,
 *            evidence: string, suggestion: string,
 *            workoutTitle?: string, date?: string,
 *            occurrences: number, firstDate?: string, lastDate?: string}} Finding
 */

const LB_PER_KG = 2.2046;
const KG_PER_LB = 0.4536;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Default audit window: the most recent 20 workouts AND at most 56 days
 * back from the latest workout — whichever cap covers less old history.
 * Anchoring the 56 days at the latest workout (not at "today") means a
 * returning lifter still gets a report instead of an empty window, while
 * the leg-day gap is still measured against today. Workouts before the
 * window are used only as context (previous top set, last leg session),
 * never as findings, so an lb/kg mix-up on the first audited session is
 * still caught. Pass { window: 'all' } (or { auditAll: true }) to audit
 * the full history explicitly.
 */
export const AUDIT_WINDOW = { maxWorkouts: 20, maxDays: 56 };

/** Minimum absolute change (kg) before a load jump is worth flagging. */
const LOAD_JUMP_MIN_DELTA_KG = 5;
/** Gaps longer than this make a load change context, not a warning. */
const LOAD_JUMP_LONG_GAP_DAYS = 45;

/**
 * Score calibration (see README): each grouped finding costs base points
 * by severity plus a small amount per extra occurrence; the total per
 * rule is capped so one noisy rule cannot zero the score; the capped
 * total is normalized by sessions audited (reference: 12 sessions), so
 * the same findings spread over a longer history cost less.
 */
export const SCORE = {
  basePoints: { fail: 7, warn: 3.5, info: 0.75 },
  extraOccurrencePoints: { fail: 1.5, warn: 0.75, info: 0.25 },
  ruleCap: 18,
  referenceSessions: 12,
  minFactor: 0.6,
  maxFactor: 1.5,
};

export const RULES = [
  { id: 'load-jump', name: 'Load jump', description: 'Top-set weight changed more than +50% or −33% (and at least 5 kg) versus the previous session of the same exercise. After a gap over 45 days it is reported as info, since a machine or gym change is likely.' },
  { id: 'unit-suspicion', name: 'lb/kg unit suspicion', description: 'Load changed by almost exactly ×2.2046 or ×0.4536 — the classic pounds/kilograms mix-up.' },
  { id: 'empty-sets', name: 'Empty sets', description: 'Sets logged with no reps, weight, distance or duration.' },
  { id: 'incomplete-session', name: 'Incomplete session', description: 'Sessions with a single exercise or almost no working sets — usually an accidental save.' },
  { id: 'routine-drift', name: 'Routine drift', description: 'Routine exercises missing without equivalent replacements, or a session far shorter than planned. Swapping exercises is normal and only reported as info.' },
  { id: 'rpe-missing', name: 'RPE not tracked', description: 'RPE missing on almost every working set, so effort cannot be audited later.' },
  { id: 'volume-outlier', name: 'Volume outlier', description: 'Session volume far from the median for sessions with the same title.' },
  { id: 'duplicate-session', name: 'Probable duplicate', description: 'Two sessions with the same title starting within three hours of each other.' },
  { id: 'leg-day-gap', name: 'Leg day gap', description: 'Days since the last session that included leg exercises.' },
];

const LEG_MUSCLE_GROUPS = new Set([
  'quadriceps', 'hamstrings', 'glutes', 'calves', 'adductors', 'abductors',
]);

const LEG_KEYWORDS =
  /\b(squat|leg|deadlift|lunge|calf|hamstring|quad|glute|hip thrust|romanian|rdl|sentadilla|pierna|prensa|femoral|gl[úu]teo|pantorrilla|zancada|peso muerto)\b/i;

/** @param {number} n @returns {string} kg with one decimal, trimmed */
function kg(n) {
  return `${Math.round(n * 10) / 10} kg`;
}

/** @param {string} iso @returns {string} YYYY-MM-DD */
function day(iso) {
  return String(iso).slice(0, 10);
}

/** Sets that count as work (everything except warm-ups). */
function workingSets(exercise) {
  return (exercise.sets ?? []).filter((s) => s.type !== 'warmup');
}

function isEmptySet(set) {
  return !(set.reps > 0) && !(set.weight_kg > 0) &&
    !(set.duration_seconds > 0) && !(set.distance_meters > 0);
}

function exerciseKey(exercise) {
  return exercise.exercise_template_id || `title:${(exercise.title ?? '').toLowerCase()}`;
}

function maxWeight(exercise) {
  let max = 0;
  for (const set of workingSets(exercise)) {
    if (set.reps > 0 && set.weight_kg > max) max = set.weight_kg;
  }
  return max;
}

function sessionVolume(workout) {
  let volume = 0;
  for (const exercise of workout.exercises ?? []) {
    for (const set of workingSets(exercise)) {
      if (set.weight_kg > 0 && set.reps > 0) volume += set.weight_kg * set.reps;
    }
  }
  return volume;
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Audit a Hevy history.
 *
 * @param {{workouts?: object[], routines?: object[], exerciseTemplates?: object[]}} data
 * @param {{now?: Date|string|number, window?: 'recent'|'all'|{maxWorkouts?: number, maxDays?: number},
 *          auditAll?: boolean}} [options]
 *        Reference "today" (injectable for tests/demo) and audit window.
 *        Default window: last 20 workouts / 56 days (see AUDIT_WINDOW).
 *        { window: 'all' } audits the full history.
 * @returns {{score: number, grade: 'pass'|'warn'|'fail',
 *            counts: {fail: number, warn: number, info: number},
 *            occurrenceCounts: {fail: number, warn: number, info: number},
 *            checksRun: number, checksPassed: number,
 *            workoutsAudited: number, workoutsAvailable: number,
 *            window: {mode: 'recent'|'all', maxWorkouts: number|null, maxDays: number|null,
 *                     workoutsAudited: number, workoutsAvailable: number,
 *                     from: string|null, to: string|null, label: string},
 *            dateRange: {from: string|null, to: string|null},
 *            findings: Finding[]}}
 *        `counts` counts grouped findings (cards); `occurrenceCounts`
 *        counts every individual occurrence behind those cards.
 */
export function audit(data, options = {}) {
  const allWorkouts = [...(data.workouts ?? [])]
    .filter((w) => w && w.start_time)
    .sort((a, b) => new Date(a.start_time) - new Date(b.start_time));
  const routines = data.routines ?? [];
  const templates = data.exerciseTemplates ?? [];
  const now = options.now ? new Date(options.now) : new Date();

  // --- audit window ---------------------------------------------------------
  const auditAll = options.auditAll === true || options.window === 'all';
  const maxWorkouts = options.window?.maxWorkouts ?? AUDIT_WINDOW.maxWorkouts;
  const maxDays = options.window?.maxDays ?? AUDIT_WINDOW.maxDays;
  let workouts = allWorkouts;
  if (!auditAll && allWorkouts.length > 0) {
    const latest = new Date(allWorkouts[allWorkouts.length - 1].start_time);
    const cutoff = latest.getTime() - maxDays * DAY_MS;
    workouts = allWorkouts
      .filter((w) => new Date(w.start_time).getTime() >= cutoff)
      .slice(-maxWorkouts);
  }
  const audited = new Set(workouts);
  const windowInfo = {
    mode: auditAll ? 'all' : 'recent',
    maxWorkouts: auditAll ? null : maxWorkouts,
    maxDays: auditAll ? null : maxDays,
    workoutsAudited: workouts.length,
    workoutsAvailable: allWorkouts.length,
    from: workouts.length ? day(workouts[0].start_time) : null,
    to: workouts.length ? day(workouts[workouts.length - 1].start_time) : null,
    label: auditAll
      ? `Full history · ${workouts.length} workout(s) audited`
      : `Last ${workouts.length} workout(s) of ${allWorkouts.length} available · ` +
        `max ${maxWorkouts} workouts / ${maxDays} days`,
  };

  /** Raw (ungrouped) findings; each carries an internal groupKey. */
  const rawFindings = [];
  const add = (finding) => rawFindings.push(finding);

  // --- (a) load jumps + (b) lb/kg unit suspicion ---------------------------
  // Track the previous session's top weight per exercise. A ratio of almost
  // exactly 2.2046 (or its inverse) is reported as a unit error instead of a
  // generic jump, because the fix is different.
  const previousTop = new Map();
  // Iterate the full history so the first audited session still has a
  // previous top set as context; only audited sessions produce findings.
  for (const workout of allWorkouts) {
    for (const exercise of workout.exercises ?? []) {
      const top = maxWeight(exercise);
      if (top <= 0) continue;
      const key = exerciseKey(exercise);
      const prev = previousTop.get(key);
      if (prev && prev.top > 0 && audited.has(workout)) {
        const ratio = top / prev.top;
        const near = (target) => Math.abs(ratio - target) / target <= 0.04;
        if (near(LB_PER_KG) || near(KG_PER_LB)) {
          // A near-exact conversion factor is a strong signal at any load
          // and after any gap: always a fail when inside the window.
          add({
            severity: 'fail',
            rule: 'unit-suspicion',
            groupKey: `unit-suspicion:${key}`,
            title: `Possible lb/kg mix-up on ${exercise.title}`,
            evidence: `Top set went from ${kg(prev.top)} (${day(prev.date)}) to ${kg(top)} (${day(workout.start_time)}), a ×${ratio.toFixed(2)} change — almost exactly the lb↔kg conversion factor.`,
            suggestion: 'Check whether this session was logged in pounds while Hevy stored kilograms (or the reverse) and fix the weight if so.',
            workoutTitle: workout.title,
            date: day(workout.start_time),
          });
        } else if (
          (ratio > 1.5 || ratio < 0.67) &&
          Math.abs(top - prev.top) >= LOAD_JUMP_MIN_DELTA_KG
        ) {
          const pct = Math.round((ratio - 1) * 100);
          const gapDays = Math.floor(
            (new Date(workout.start_time) - new Date(prev.date)) / DAY_MS,
          );
          const longGap = gapDays > LOAD_JUMP_LONG_GAP_DAYS;
          add({
            severity: longGap ? 'info' : 'warn',
            rule: 'load-jump',
            groupKey: `load-jump:${key}`,
            title: longGap
              ? `Load changed after a long gap on ${exercise.title}`
              : `Unusual load change on ${exercise.title}`,
            evidence: `Top set ${kg(prev.top)} (${day(prev.date)}) → ${kg(top)} (${day(workout.start_time)}), ${pct > 0 ? '+' : ''}${pct}% between sessions of the same exercise${longGap ? `, ${gapDays} days apart` : ''}.`,
            suggestion: longGap
              ? 'After a gap this long a different machine, gym or a fresh start is likely, so the numbers may simply not be comparable. Only verify if you know the setup was identical.'
              : 'If you changed machine or gym, the numbers may not be comparable. Otherwise verify the logged weight — one wrong entry poisons every PR and chart after it.',
            workoutTitle: workout.title,
            date: day(workout.start_time),
          });
        }
      }
      previousTop.set(key, { top, date: workout.start_time });
    }
  }

  // --- (c) empty sets + (d) incomplete sessions ----------------------------
  for (const workout of workouts) {
    const exercises = workout.exercises ?? [];
    const allSets = exercises.flatMap((e) => e.sets ?? []);
    const empty = allSets.filter(isEmptySet).length;
    if (empty > 0) {
      add({
        severity: empty === allSets.length ? 'fail' : 'warn',
        rule: 'empty-sets',
        groupKey: `empty-sets:${(workout.title ?? '').toLowerCase()}`,
        title: `Empty sets in “${workout.title}”`,
        evidence: `${empty} of ${allSets.length} sets on ${day(workout.start_time)} have no reps, weight, distance or duration.`,
        suggestion: 'Delete the empty sets or fill them in; they inflate set counts and distort volume stats.',
        workoutTitle: workout.title,
        date: day(workout.start_time),
      });
    }
    const workCount = exercises.reduce((n, e) => n + workingSets(e).filter((s) => !isEmptySet(s)).length, 0);
    if (exercises.length === 0) {
      add({
        severity: 'fail',
        rule: 'incomplete-session',
        groupKey: `incomplete-session:${(workout.title ?? '').toLowerCase()}`,
        title: `Empty session “${workout.title}”`,
        evidence: `Session on ${day(workout.start_time)} contains no exercises at all.`,
        suggestion: 'This looks like an accidental save. Delete it so frequency stats stay honest.',
        workoutTitle: workout.title,
        date: day(workout.start_time),
      });
    } else if (exercises.length === 1 || workCount <= 2) {
      add({
        severity: 'warn',
        rule: 'incomplete-session',
        groupKey: `incomplete-session:${(workout.title ?? '').toLowerCase()}`,
        title: `Suspiciously short session “${workout.title}”`,
        evidence: `Session on ${day(workout.start_time)} has ${exercises.length} exercise(s) and ${workCount} working set(s).`,
        suggestion: 'If this was an accidental or partial save, merge it into the real session or delete it.',
        workoutTitle: workout.title,
        date: day(workout.start_time),
      });
    }
  }

  // --- (e) routine drift ----------------------------------------------------
  const routineById = new Map(routines.map((r) => [r.id, r]));
  for (const workout of workouts) {
    if (!workout.routine_id) continue;
    // A one-exercise stub is already reported as incomplete; flagging every
    // planned exercise as "skipped" too would double-count the same problem.
    if ((workout.exercises ?? []).length <= 1) continue;
    const routine = routineById.get(workout.routine_id);
    if (!routine) continue;
    const planned = new Map((routine.exercises ?? []).map((e) => [exerciseKey(e), e.title]));
    const done = new Map((workout.exercises ?? []).map((e) => [exerciseKey(e), e.title]));
    const missing = [...planned].filter(([k]) => !done.has(k)).map(([, t]) => t);
    const extras = [...done].filter(([k]) => !planned.has(k)).map(([, t]) => t);
    if (planned.size === 0 || (missing.length === 0 && extras.length === 0)) continue;

    // Substituting exercises is normal training, not a logging error.
    // Drift is only a warning when at least half the planned exercises
    // are missing without equivalent replacements, or the session ended
    // up far shorter than the routine (by exercise count or planned
    // working sets, when the routine carries set targets).
    const plannedSets = (routine.exercises ?? [])
      .reduce((n, e) => n + workingSets(e).length, 0);
    const doneSets = (workout.exercises ?? [])
      .reduce((n, e) => n + workingSets(e).filter((s) => !isEmptySet(s)).length, 0);
    const missingShare = missing.length / planned.size;
    const replaced = extras.length >= missing.length;
    const veryShort =
      done.size * 2 <= planned.size ||
      (plannedSets > 0 && doneSets * 2 < plannedSets);
    const warn = missing.length > 0 && ((missingShare >= 0.5 && !replaced) || veryShort);

    add({
      severity: warn ? 'warn' : 'info',
      rule: 'routine-drift',
      groupKey: `routine-drift:${routine.id ?? (routine.title ?? '').toLowerCase()}`,
      title: warn
        ? `Routine mostly skipped in “${workout.title}”`
        : `Routine changed in “${workout.title}”`,
      evidence:
        `On ${day(workout.start_time)} the routine “${routine.title}” planned ${planned.size} exercise(s)` +
        `${missing.length ? `; missing ${missing.join(', ')} (${missing.length} of ${planned.size})` : ''}` +
        `${extras.length ? `; added ${extras.join(', ')} instead` : ''}` +
        `${plannedSets > 0 ? `; ${doneSets} working set(s) logged vs ${plannedSets} planned` : ''}.`,
      suggestion: warn
        ? 'Most of the planned session did not happen or was not logged. If it was cut short on purpose, fine — otherwise the skipped work is invisible in your history.'
        : 'Swapping or skipping an exercise now and then is normal. If this is the new permanent version, update the routine so drift stays meaningful.',
      workoutTitle: workout.title,
      date: day(workout.start_time),
    });
  }

  // --- (f) RPE missing -------------------------------------------------------
  let workSets = 0;
  let rpeSets = 0;
  for (const workout of workouts) {
    for (const exercise of workout.exercises ?? []) {
      for (const set of workingSets(exercise)) {
        if (set.reps > 0) {
          workSets += 1;
          if (set.rpe != null) rpeSets += 1;
        }
      }
    }
  }
  if (workSets >= 10 && rpeSets / workSets < 0.1) {
    add({
      severity: 'info',
      rule: 'rpe-missing',
      groupKey: 'rpe-missing',
      title: 'RPE is almost never logged',
      evidence: `Only ${rpeSets} of ${workSets} working sets (${Math.round((rpeSets / workSets) * 100)}%) have an RPE value.`,
      suggestion: 'Logging RPE on top sets makes fatigue and progression auditable later — without it, a plateau and a bad week look identical.',
    });
  }

  // --- (g) volume outliers ---------------------------------------------------
  const byTitle = new Map();
  for (const workout of workouts) {
    const workCount = (workout.exercises ?? [])
      .reduce((n, e) => n + workingSets(e).filter((s) => !isEmptySet(s)).length, 0);
    const volume = sessionVolume(workout);
    if (workCount <= 2 || volume <= 0) continue; // incomplete sessions are their own finding
    const key = (workout.title ?? '').toLowerCase();
    if (!byTitle.has(key)) byTitle.set(key, []);
    byTitle.get(key).push({ workout, volume });
  }
  for (const sessions of byTitle.values()) {
    if (sessions.length < 4) continue;
    const med = median(sessions.map((s) => s.volume));
    if (med <= 0) continue;
    for (const { workout, volume } of sessions) {
      const ratio = volume / med;
      if (ratio >= 1.8 || ratio <= 0.5) {
        add({
          severity: 'warn',
          rule: 'volume-outlier',
          groupKey: `volume-outlier:${(workout.title ?? '').toLowerCase()}`,
          title: `Volume outlier in “${workout.title}”`,
          evidence: `Session volume ${Math.round(volume).toLocaleString('en-US')} kg on ${day(workout.start_time)} is ${ratio.toFixed(1)}× the median (${Math.round(med).toLocaleString('en-US')} kg) for ${sessions.length} sessions with this title.`,
          suggestion: 'A marathon session, a merged double session, or a logging error — worth a look before trusting weekly volume trends.',
          workoutTitle: workout.title,
          date: day(workout.start_time),
        });
      }
    }
  }

  // --- (h) probable duplicates ----------------------------------------------
  // Full history for context; only duplicates landing inside the window
  // are reported.
  for (let i = 1; i < allWorkouts.length; i += 1) {
    const a = allWorkouts[i - 1];
    const b = allWorkouts[i];
    const gapHours = (new Date(b.start_time) - new Date(a.start_time)) / 3_600_000;
    if (
      audited.has(b) &&
      a.id !== b.id &&
      (a.title ?? '').toLowerCase() === (b.title ?? '').toLowerCase() &&
      gapHours >= 0 && gapHours <= 3
    ) {
      add({
        severity: 'warn',
        rule: 'duplicate-session',
        groupKey: `duplicate-session:${(b.title ?? '').toLowerCase()}`,
        title: `Probable duplicate “${b.title}”`,
        evidence: `Two sessions titled “${b.title}” start ${gapHours < 1 ? `${Math.round(gapHours * 60)} minutes` : `${gapHours.toFixed(1)} hours`} apart on ${day(b.start_time)}.`,
        suggestion: 'If one is an accidental double-save, delete it; duplicates inflate frequency and streaks.',
        workoutTitle: b.title,
        date: day(b.start_time),
      });
    }
  }

  // --- (i) leg day gap --------------------------------------------------------
  const templateById = new Map(templates.map((t) => [t.id, t]));
  const isLegExercise = (exercise) => {
    const template = templateById.get(exercise.exercise_template_id);
    if (template?.primary_muscle_group) {
      return LEG_MUSCLE_GROUPS.has(String(template.primary_muscle_group).toLowerCase());
    }
    return LEG_KEYWORDS.test(exercise.title ?? '');
  };
  // Last leg session is looked up in the full history: a leg session just
  // before the window still counts, and the gap is measured against today.
  const legSessions = allWorkouts.filter((w) => (w.exercises ?? []).some(isLegExercise));
  if (workouts.length > 0) {
    if (legSessions.length === 0) {
      const spanDays = Math.floor((now - new Date(allWorkouts[0].start_time)) / DAY_MS);
      if (spanDays >= 14) {
        add({
          severity: 'warn',
          rule: 'leg-day-gap',
          groupKey: 'leg-day-gap',
          title: 'No leg session in the available history',
          evidence: `${allWorkouts.length} sessions available over ${spanDays} days (${workouts.length} audited), none of them includes a leg exercise.`,
          suggestion: 'Either leg day is not being logged, or it is not happening. Both are worth fixing.',
        });
      }
    } else {
      const lastLeg = legSessions[legSessions.length - 1];
      const gapDays = Math.floor((now - new Date(lastLeg.start_time)) / DAY_MS);
      if (gapDays > 10) {
        add({
          severity: gapDays > 21 ? 'fail' : 'warn',
          rule: 'leg-day-gap',
          groupKey: 'leg-day-gap',
          title: `Leg day was ${gapDays} days ago`,
          evidence: `Last session with leg exercises: “${lastLeg.title}” on ${day(lastLeg.start_time)}. Upper-body sessions kept happening in the meantime.`,
          suggestion: 'Schedule the next leg session before the gap becomes the routine.',
          workoutTitle: lastLeg.title,
          date: day(lastLeg.start_time),
        });
      }
    }
  }

  // --- grouping ---------------------------------------------------------------
  // One card per rule + subject + severity, with the occurrence count and
  // the most recent occurrence's evidence. Repeated noise (the same load
  // jump or routine drift week after week) becomes one actionable card.
  const groups = new Map();
  for (const raw of rawFindings) {
    const key = `${raw.severity}:${raw.groupKey ?? raw.rule}`;
    const existing = groups.get(key);
    if (!existing) {
      const { groupKey, ...finding } = raw;
      groups.set(key, {
        ...finding,
        occurrences: 1,
        firstDate: raw.date,
        lastDate: raw.date,
      });
    } else {
      existing.occurrences += 1;
      if (raw.date && (!existing.firstDate || raw.date < existing.firstDate)) {
        existing.firstDate = raw.date;
      }
      // Keep the most recent occurrence's title/evidence/suggestion.
      if (raw.date && (!existing.lastDate || raw.date >= existing.lastDate)) {
        const { groupKey, ...finding } = raw;
        Object.assign(existing, finding, {
          occurrences: existing.occurrences,
          firstDate: existing.firstDate,
          lastDate: raw.date,
        });
      }
    }
  }
  const findings = [...groups.values()];

  // --- score & grade ----------------------------------------------------------
  // counts = grouped cards; occurrenceCounts = every occurrence behind them.
  const counts = { fail: 0, warn: 0, info: 0 };
  const occurrenceCounts = { fail: 0, warn: 0, info: 0 };
  for (const f of findings) {
    counts[f.severity] += 1;
    occurrenceCounts[f.severity] += f.occurrences;
  }

  const penaltyByRule = new Map();
  for (const f of findings) {
    const points =
      SCORE.basePoints[f.severity] +
      SCORE.extraOccurrencePoints[f.severity] * (f.occurrences - 1);
    penaltyByRule.set(f.rule, (penaltyByRule.get(f.rule) ?? 0) + points);
  }
  const cappedPenalty = [...penaltyByRule.values()]
    .reduce((sum, points) => sum + Math.min(points, SCORE.ruleCap), 0);
  const densityFactor = workouts.length === 0
    ? 0
    : Math.min(
        SCORE.maxFactor,
        Math.max(SCORE.minFactor, Math.sqrt(SCORE.referenceSessions / workouts.length)),
      );
  const score = Math.max(0, Math.min(100, Math.round(100 - cappedPenalty * densityFactor)));
  const grade = score < 40 || counts.fail >= 4
    ? 'fail'
    : counts.fail + counts.warn > 0 ? 'warn' : 'pass';

  const severityOrder = { fail: 0, warn: 1, info: 2 };
  findings.sort((a, b) =>
    severityOrder[a.severity] - severityOrder[b.severity] ||
    String(b.date ?? '').localeCompare(String(a.date ?? '')));

  const rulesWithFindings = new Set(findings.map((f) => f.rule));
  return {
    score,
    grade,
    counts,
    occurrenceCounts,
    checksRun: RULES.length,
    checksPassed: RULES.filter((r) => !rulesWithFindings.has(r.id)).length,
    workoutsAudited: workouts.length,
    workoutsAvailable: allWorkouts.length,
    window: windowInfo,
    dateRange: { from: windowInfo.from, to: windowInfo.to },
    findings,
  };
}
