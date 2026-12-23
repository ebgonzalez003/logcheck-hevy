import assert from 'node:assert/strict';
import { test } from 'node:test';
import { audit } from '../src/audit.js';
import { demoData } from '../src/demo-data.js';

const NOW = new Date('2026-12-23T12:00:00Z');

function workout(id, startTime, title, exercises, routineId = null) {
  return { id, title, routine_id: routineId, start_time: startTime, end_time: startTime, exercises };
}

function exercise(title, templateId, setList) {
  return { title, exercise_template_id: templateId, sets: setList };
}

function set(weightKg, reps, extra = {}) {
  return { index: 0, type: 'normal', weight_kg: weightKg, reps, rpe: 8, ...extra };
}

function rulesOf(report) {
  return new Set(report.findings.map((f) => f.rule));
}

test('clean history passes with score 100', () => {
  const report = audit({
    workouts: [
      workout('1', '2026-12-20T18:00:00Z', 'Upper A', [
        exercise('Bench Press', 'bench', [set(60, 8), set(60, 8), set(60, 8)]),
        exercise('Seated Cable Row', 'row', [set(50, 10), set(50, 10), set(50, 10)]),
      ]),
      workout('2', '2026-12-22T18:00:00Z', 'Lower A', [
        exercise('Squat (Barbell)', 'squat', [set(90, 5), set(90, 5), set(90, 5)]),
        exercise('Leg Press', 'legpress', [set(180, 10), set(180, 10), set(180, 10)]),
      ]),
    ],
  }, { now: NOW });
  assert.equal(report.grade, 'pass');
  assert.equal(report.score, 100);
  assert.equal(report.findings.length, 0);
  assert.equal(report.checksPassed, report.checksRun);
});

test('load jump over +50% warns, drop over 33% warns', () => {
  const report = audit({
    workouts: [
      workout('1', '2026-12-10T18:00:00Z', 'Upper A', [exercise('Seated Cable Row', 'row', [set(50, 10), set(50, 10), set(50, 10)])]),
      workout('2', '2026-12-14T18:00:00Z', 'Upper A', [exercise('Seated Cable Row', 'row', [set(85, 10), set(85, 10), set(85, 10)])]),
      workout('3', '2026-12-18T18:00:00Z', 'Upper A', [exercise('Seated Cable Row', 'row', [set(50, 10), set(50, 10), set(50, 10)])]),
    ],
  }, { now: NOW });
  // Both jumps are the same rule + exercise, so they group into one card
  // with two occurrences and the most recent evidence.
  const jumps = report.findings.filter((f) => f.rule === 'load-jump');
  assert.equal(jumps.length, 1);
  assert.equal(jumps[0].occurrences, 2);
  assert.equal(jumps[0].severity, 'warn');
  assert.match(jumps[0].evidence, /85 kg/);
  assert.match(jumps[0].evidence, /50 kg/);
  assert.equal(report.occurrenceCounts.warn >= 2, true);
});

test('ratio near 2.2046 is a unit suspicion fail, not a generic jump', () => {
  const report = audit({
    workouts: [
      workout('1', '2026-12-10T18:00:00Z', 'Upper A', [exercise('Lat Pulldown', 'lat', [set(57.5, 10), set(57.5, 10), set(57.5, 10)])]),
      workout('2', '2026-12-14T18:00:00Z', 'Upper A', [exercise('Lat Pulldown', 'lat', [set(126.8, 10), set(126.8, 10), set(126.8, 10)])]),
    ],
  }, { now: NOW });
  assert.ok(rulesOf(report).has('unit-suspicion'));
  assert.ok(!rulesOf(report).has('load-jump'));
  assert.equal(report.findings.find((f) => f.rule === 'unit-suspicion').severity, 'fail');
});

test('empty sets and incomplete sessions are flagged', () => {
  const report = audit({
    workouts: [
      workout('1', '2026-12-22T18:00:00Z', 'Upper A', [
        exercise('Bench Press', 'bench', [set(null, null), set(null, null)]),
      ]),
    ],
  }, { now: NOW });
  assert.ok(rulesOf(report).has('empty-sets'));
  assert.ok(rulesOf(report).has('incomplete-session'));
  assert.equal(report.findings.find((f) => f.rule === 'empty-sets').severity, 'fail');
});

test('routine drift reports skipped and extra exercises', () => {
  const routine = {
    id: 'r1',
    title: 'Upper A',
    exercises: [exercise('Bench Press', 'bench', []), exercise('Bicep Curl', 'curl', [])],
  };
  const report = audit({
    routines: [routine],
    workouts: [
      workout('1', '2026-12-22T18:00:00Z', 'Upper A', [
        exercise('Bench Press', 'bench', [set(60, 8), set(60, 8), set(60, 8)]),
        exercise('Overhead Press', 'ohp', [set(30, 10), set(30, 10)]),
      ], 'r1'),
    ],
  }, { now: NOW });
  const drift = report.findings.find((f) => f.rule === 'routine-drift');
  assert.ok(drift);
  // One exercise swapped for another is a routine change, not a warning.
  assert.equal(drift.severity, 'info');
  assert.match(drift.title, /Routine changed/);
  assert.match(drift.evidence, /Bicep Curl/);
  assert.match(drift.evidence, /Overhead Press/);
});

test('missing RPE is info only', () => {
  const setsNoRpe = Array.from({ length: 12 }, () => set(60, 8, { rpe: null }));
  const report = audit({
    workouts: [workout('1', '2026-12-22T18:00:00Z', 'Upper A', [exercise('Bench Press', 'bench', setsNoRpe)])],
  }, { now: NOW });
  const finding = report.findings.find((f) => f.rule === 'rpe-missing');
  assert.ok(finding);
  assert.equal(finding.severity, 'info');
});

test('volume outlier versus same-title median', () => {
  const session = (id, date, setCount) => workout(id, date, 'Upper A', [
    exercise('Bench Press', 'bench', Array.from({ length: setCount }, () => set(60, 8))),
  ]);
  const report = audit({
    workouts: [
      session('1', '2026-12-01T18:00:00Z', 3),
      session('2', '2026-12-05T18:00:00Z', 3),
      session('3', '2026-12-09T18:00:00Z', 3),
      session('4', '2026-12-13T18:00:00Z', 3),
      session('5', '2026-12-17T18:00:00Z', 9),
    ],
  }, { now: NOW });
  const outliers = report.findings.filter((f) => f.rule === 'volume-outlier');
  assert.equal(outliers.length, 1);
  assert.match(outliers[0].evidence, /3\.0×/);
});

test('probable duplicate within three hours', () => {
  const report = audit({
    workouts: [
      workout('1', '2026-12-22T18:00:00Z', 'Upper A', [exercise('Bench Press', 'bench', [set(60, 8), set(60, 8), set(60, 8)])]),
      workout('2', '2026-12-22T19:00:00Z', 'Upper A', [exercise('Bench Press', 'bench', [set(60, 8), set(60, 8), set(60, 8)])]),
    ],
  }, { now: NOW });
  assert.ok(rulesOf(report).has('duplicate-session'));
});

test('leg day gap uses muscle group, then keyword fallback', () => {
  const byMuscle = audit({
    exerciseTemplates: [{ id: 'lp', title: 'Machine X', primary_muscle_group: 'quadriceps' }],
    workouts: [
      workout('1', '2026-11-30T18:00:00Z', 'Lower A', [exercise('Machine X', 'lp', [set(180, 10), set(180, 10), set(180, 10)])]),
      workout('2', '2026-12-22T18:00:00Z', 'Upper A', [exercise('Bench Press', 'bench', [set(60, 8), set(60, 8), set(60, 8)])]),
    ],
  }, { now: NOW });
  const gap = byMuscle.findings.find((f) => f.rule === 'leg-day-gap');
  assert.ok(gap);
  assert.match(gap.title, /22 days/);
  assert.equal(gap.severity, 'fail');

  const byKeyword = audit({
    workouts: [
      workout('1', '2026-12-20T18:00:00Z', 'Pierna', [exercise('Sentadilla', 'sq', [set(90, 5), set(90, 5), set(90, 5)])]),
    ],
  }, { now: NOW });
  assert.ok(!rulesOf(byKeyword).has('leg-day-gap'));
});

test('demo data triggers every rule and grades warn', () => {
  const demo = demoData(NOW);
  const report = audit(demo, { now: demo.now });
  const rules = rulesOf(report);
  for (const rule of [
    'load-jump', 'unit-suspicion', 'empty-sets', 'incomplete-session',
    'routine-drift', 'rpe-missing', 'volume-outlier', 'duplicate-session', 'leg-day-gap',
  ]) {
    assert.ok(rules.has(rule), `demo should trigger ${rule}`);
  }
  assert.equal(report.grade, 'warn');
  assert.ok(report.score > 0 && report.score < 100);
  assert.equal(report.workoutsAudited, demo.workouts.length);
  assert.equal(report.window.mode, 'recent');
  assert.equal(report.window.workoutsAvailable, demo.workouts.length);
  // The demo's routine swap is info now; the two fails stay fails.
  assert.equal(report.counts.fail, 2);
  assert.equal(report.findings.find((f) => f.rule === 'routine-drift').severity, 'info');
});

test('empty history does not crash', () => {
  const report = audit({ workouts: [] }, { now: NOW });
  assert.equal(report.workoutsAudited, 0);
  assert.equal(report.dateRange.from, null);
});
