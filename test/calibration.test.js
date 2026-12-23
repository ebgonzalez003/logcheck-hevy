import assert from 'node:assert/strict';
import { test } from 'node:test';
import { audit } from '../src/audit.js';

// Calibration tests (v0.2): audit window, finding grouping, capped and
// normalized score, routine-drift and load-jump noise reduction.
// All data is synthetic.

const NOW = new Date('2026-12-23T12:00:00Z');
const DAY_MS = 24 * 60 * 60 * 1000;

function set(weightKg, reps, extra = {}) {
  return { index: 0, type: 'normal', weight_kg: weightKg, reps, rpe: 8, ...extra };
}

function exercise(title, templateId, setList) {
  return { title, exercise_template_id: templateId, sets: setList };
}

function workout(id, startTime, title, exercises, routineId = null) {
  return { id, title, routine_id: routineId, start_time: startTime, end_time: startTime, exercises };
}

/** Clean session: bench + squat, stable loads, RPE logged. */
function cleanSession(id, date) {
  return workout(id, date.toISOString(), 'Full Body', [
    exercise('Bench Press', 'bench', [set(60, 8), set(60, 8), set(60, 8)]),
    exercise('Squat (Barbell)', 'squat', [set(90, 5), set(90, 5), set(90, 5)]),
  ]);
}

function sessionsEveryTwoDays(count, latest = new Date('2026-12-22T18:00:00Z')) {
  return Array.from({ length: count }, (_, i) =>
    cleanSession(`s${i}`, new Date(latest.getTime() - (count - 1 - i) * 2 * DAY_MS)));
}

test('default window caps at 20 workouts; window=all audits everything', () => {
  const workouts = sessionsEveryTwoDays(30);
  const recent = audit({ workouts }, { now: NOW });
  assert.equal(recent.window.mode, 'recent');
  assert.equal(recent.workoutsAudited, 20);
  assert.equal(recent.workoutsAvailable, 30);
  assert.match(recent.window.label, /max 20 workouts \/ 56 days/);
  assert.equal(recent.score, 100);

  const all = audit({ workouts }, { now: NOW, window: 'all' });
  assert.equal(all.window.mode, 'all');
  assert.equal(all.workoutsAudited, 30);
});

test('default window caps at 56 days back from the latest workout', () => {
  const workouts = [
    cleanSession('1', new Date('2026-07-01T18:00:00Z')),
    cleanSession('2', new Date('2026-09-01T18:00:00Z')),
    cleanSession('3', new Date('2026-10-01T18:00:00Z')),
    cleanSession('4', new Date('2026-12-22T18:00:00Z')),
  ];
  const report = audit({ workouts }, { now: NOW });
  assert.equal(report.workoutsAudited, 1);
  assert.equal(report.workoutsAvailable, 4);
  assert.equal(report.dateRange.from, '2026-12-22');
});

test('lb/kg fail is caught on the first audited session using pre-window context', () => {
  const lat = (kg) => exercise('Lat Pulldown', 'lat', [set(kg, 10), set(kg, 10), set(kg, 10)]);
  const squat = exercise('Squat (Barbell)', 'squat', [set(90, 5), set(90, 5), set(90, 5)]);
  const report = audit({
    workouts: [
      // 73 days before the latest session: outside the window, context only.
      workout('old', '2026-10-10T18:00:00Z', 'Upper A', [lat(57.5), squat]),
      workout('new', '2026-12-22T18:00:00Z', 'Upper A', [lat(126.8), squat]),
    ],
  }, { now: NOW });
  assert.equal(report.workoutsAudited, 1);
  const finding = report.findings.find((f) => f.rule === 'unit-suspicion');
  assert.ok(finding, 'unit suspicion must survive the window and the long gap');
  assert.equal(finding.severity, 'fail');
});

test('repeated routine drift groups into one card with occurrence count', () => {
  const routine = {
    id: 'r1',
    title: 'Upper A',
    exercises: [
      exercise('Bench Press', 'bench', []),
      exercise('Seated Cable Row', 'row', []),
      exercise('Lat Pulldown', 'lat', []),
      exercise('Bicep Curl', 'curl', []),
    ],
  };
  const session = (id, date) => workout(id, date, 'Upper A', [
    exercise('Bench Press', 'bench', [set(60, 8), set(60, 8), set(60, 8)]),
    exercise('Seated Cable Row', 'row', [set(50, 10), set(50, 10), set(50, 10)]),
    exercise('Lat Pulldown', 'lat', [set(55, 10), set(55, 10), set(55, 10)]),
    // Bicep Curl skipped every time: 1 of 4 missing, no replacement -> info.
  ], 'r1');
  const report = audit({
    routines: [routine],
    workouts: [
      session('1', '2026-12-16T18:00:00Z'),
      session('2', '2026-12-19T18:00:00Z'),
      session('3', '2026-12-22T18:00:00Z'),
    ],
  }, { now: NOW });
  const drift = report.findings.filter((f) => f.rule === 'routine-drift');
  assert.equal(drift.length, 1);
  assert.equal(drift[0].occurrences, 3);
  assert.equal(drift[0].severity, 'info');
  assert.equal(drift[0].firstDate, '2026-12-16');
  assert.equal(drift[0].lastDate, '2026-12-22');
  assert.equal(report.counts.info, 1);
  assert.equal(report.occurrenceCounts.info, 3);
});

test('score caps penalty per rule: 20 load jumps cannot zero the score', () => {
  const many = (kg) => [
    ...Array.from({ length: 20 }, (_, i) =>
      exercise(`Machine ${i}`, `m${i}`, [set(kg, 10), set(kg, 10), set(kg, 10)])),
    exercise('Squat (Barbell)', 'squat', [set(90, 5), set(90, 5), set(90, 5)]),
  ];
  const report = audit({
    workouts: [
      workout('1', '2026-12-20T18:00:00Z', 'Upper A', many(50)),
      workout('2', '2026-12-22T18:00:00Z', 'Upper A', many(85)),
    ],
  }, { now: NOW });
  assert.equal(report.counts.warn, 20);
  // Uncapped this was 20 warnings; capped at 18 rule points × 1.5 density.
  assert.ok(report.score >= 70, `score ${report.score} should stay well above 0`);
});

test('score normalizes by sessions audited: same findings, longer history, higher score', () => {
  const build = (count) => {
    const latest = new Date('2026-12-22T18:00:00Z');
    return Array.from({ length: count }, (_, i) => {
      const kg = i === 0 ? 50 : 85; // four exercises jump once, then stay
      return workout(`s${i}`,
        new Date(latest.getTime() - (count - 1 - i) * 2 * DAY_MS).toISOString(),
        'Upper A',
        [
          ...Array.from({ length: 4 }, (_, j) =>
            exercise(`Machine ${j}`, `m${j}`, [set(kg, 10), set(kg, 10), set(kg, 10)])),
          exercise('Squat (Barbell)', 'squat', [set(90, 5), set(90, 5), set(90, 5)]),
        ]);
    });
  };
  const short = audit({ workouts: build(2) }, { now: NOW });
  const long = audit({ workouts: build(20) }, { now: NOW });
  assert.equal(short.counts.warn, 4);
  assert.equal(long.counts.warn, 4);
  assert.ok(long.score > short.score,
    `20-session score ${long.score} should beat 2-session score ${short.score}`);
});

test('routine drift warns only when half the routine is missing without replacements', () => {
  const routine = {
    id: 'r1',
    title: 'Upper A',
    exercises: [
      exercise('Bench Press', 'bench', []),
      exercise('Seated Cable Row', 'row', []),
      exercise('Lat Pulldown', 'lat', []),
      exercise('Bicep Curl', 'curl', []),
    ],
  };
  const report = audit({
    routines: [routine],
    workouts: [workout('1', '2026-12-22T18:00:00Z', 'Upper A', [
      exercise('Bench Press', 'bench', [set(60, 8), set(60, 8), set(60, 8)]),
      exercise('Seated Cable Row', 'row', [set(50, 10), set(50, 10), set(50, 10)]),
    ], 'r1')],
  }, { now: NOW });
  const drift = report.findings.find((f) => f.rule === 'routine-drift');
  assert.ok(drift);
  assert.equal(drift.severity, 'warn');
  assert.match(drift.evidence, /2 of 4/);
});

test('routine drift warns when the session is far shorter than planned sets', () => {
  const planned = (title, id) => exercise(title, id, [set(null, null), set(null, null), set(null, null)]);
  const routine = {
    id: 'r1',
    title: 'Upper A',
    exercises: [
      planned('Bench Press', 'bench'),
      planned('Seated Cable Row', 'row'),
      planned('Lat Pulldown', 'lat'),
      planned('Bicep Curl', 'curl'),
    ],
  };
  const report = audit({
    routines: [routine],
    workouts: [workout('1', '2026-12-22T18:00:00Z', 'Upper A', [
      exercise('Bench Press', 'bench', [set(60, 8)]),
      exercise('Seated Cable Row', 'row', [set(50, 10)]),
      exercise('Lat Pulldown', 'lat', [set(55, 10)]),
      exercise('Overhead Press', 'ohp', [set(30, 10)]), // swap, but 4 sets vs 12 planned
    ], 'r1')],
  }, { now: NOW });
  const drift = report.findings.find((f) => f.rule === 'routine-drift');
  assert.ok(drift);
  assert.equal(drift.severity, 'warn');
  assert.match(drift.evidence, /4 working set\(s\) logged vs 12 planned/);
});

test('load jump needs a minimum 5 kg delta so light exercises stay quiet', () => {
  const curl = (kg) => exercise('Bicep Curl', 'curl', [set(kg, 12), set(kg, 12), set(kg, 12)]);
  const squat = exercise('Squat (Barbell)', 'squat', [set(90, 5), set(90, 5), set(90, 5)]);
  const light = audit({
    workouts: [
      workout('1', '2026-12-20T18:00:00Z', 'Upper A', [curl(5), squat]),
      workout('2', '2026-12-22T18:00:00Z', 'Upper A', [curl(8), squat]), // +60% but only +3 kg
    ],
  }, { now: NOW });
  assert.ok(!light.findings.some((f) => f.rule === 'load-jump'));

  const real = audit({
    workouts: [
      workout('1', '2026-12-20T18:00:00Z', 'Upper A', [curl(10), squat]),
      workout('2', '2026-12-22T18:00:00Z', 'Upper A', [curl(16), squat]), // +60% and +6 kg
    ],
  }, { now: NOW });
  const jump = real.findings.find((f) => f.rule === 'load-jump');
  assert.ok(jump);
  assert.equal(jump.severity, 'warn');
});

test('load jump after a gap over 45 days is info with machine-change context', () => {
  const row = (kg) => exercise('Seated Cable Row', 'row', [set(kg, 10), set(kg, 10), set(kg, 10)]);
  const squat = exercise('Squat (Barbell)', 'squat', [set(90, 5), set(90, 5), set(90, 5)]);
  const report = audit({
    workouts: [
      workout('old', '2026-10-20T18:00:00Z', 'Upper A', [row(50), squat]),
      workout('new', '2026-12-20T18:00:00Z', 'Upper A', [row(85), squat]),
    ],
  }, { now: NOW });
  const jump = report.findings.find((f) => f.rule === 'load-jump');
  assert.ok(jump);
  assert.equal(jump.severity, 'info');
  assert.match(jump.evidence, /61 days apart/);
  assert.match(jump.suggestion, /machine, gym/);
});
