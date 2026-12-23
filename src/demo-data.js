/**
 * Synthetic demo history. Entirely invented data (no real user's log) crafted
 * so the demo report exercises every audit rule: a load jump, an lb/kg
 * mix-up, empty sets, an incomplete duplicate session, routine drift, missing
 * RPE, a volume outlier and a long leg-day gap.
 *
 * Dates are generated relative to "now" so the demo never goes stale.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

function sets(weightKg, reps, count, extra = {}) {
  return Array.from({ length: count }, (_, i) => ({
    index: i,
    type: 'normal',
    weight_kg: weightKg,
    reps,
    rpe: null,
    distance_meters: null,
    duration_seconds: null,
    ...extra,
  }));
}

function emptySets(count) {
  return Array.from({ length: count }, (_, i) => ({
    index: i,
    type: 'normal',
    weight_kg: null,
    reps: null,
    rpe: null,
    distance_meters: null,
    duration_seconds: null,
  }));
}

const TEMPLATES = [
  { id: 'demo-bench', title: 'Bench Press (Barbell)', primary_muscle_group: 'chest' },
  { id: 'demo-row', title: 'Seated Cable Row', primary_muscle_group: 'upper_back' },
  { id: 'demo-lat', title: 'Lat Pulldown (Cable)', primary_muscle_group: 'lats' },
  { id: 'demo-curl', title: 'Bicep Curl (Dumbbell)', primary_muscle_group: 'biceps' },
  { id: 'demo-ohp', title: 'Overhead Press (Barbell)', primary_muscle_group: 'shoulders' },
  { id: 'demo-squat', title: 'Squat (Barbell)', primary_muscle_group: 'quadriceps' },
  { id: 'demo-legpress', title: 'Leg Press', primary_muscle_group: 'quadriceps' },
  { id: 'demo-calf', title: 'Standing Calf Raise', primary_muscle_group: 'calves' },
];

function exercise(templateId, setList) {
  const template = TEMPLATES.find((t) => t.id === templateId);
  return { title: template.title, exercise_template_id: templateId, sets: setList };
}

const ROUTINES = [
  {
    id: 'demo-routine-upper',
    title: 'Upper A',
    folder_id: null,
    exercises: ['demo-bench', 'demo-row', 'demo-lat', 'demo-curl'].map((id) => exercise(id, [])),
  },
  {
    id: 'demo-routine-lower',
    title: 'Lower A',
    folder_id: null,
    exercises: ['demo-squat', 'demo-legpress', 'demo-calf'].map((id) => exercise(id, [])),
  },
];

/**
 * @param {Date} [now]
 * @returns {{workouts: object[], routines: object[], exerciseTemplates: object[], now: Date}}
 */
export function demoData(now = new Date()) {
  let seq = 0;
  const workout = (daysAgo, hour, title, routineId, exercises) => {
    const start = new Date(now.getTime() - daysAgo * DAY_MS);
    start.setHours(hour, 0, 0, 0);
    seq += 1;
    return {
      id: `demo-workout-${seq}`,
      title,
      routine_id: routineId,
      start_time: start.toISOString(),
      end_time: new Date(start.getTime() + 65 * 60 * 1000).toISOString(),
      exercises,
    };
  };

  const upper = (bench, row, lat, curl, setCount = 3) => [
    exercise('demo-bench', sets(bench, 8, setCount)),
    exercise('demo-row', sets(row, 10, setCount)),
    exercise('demo-lat', sets(lat, 10, setCount)),
    exercise('demo-curl', sets(curl, 12, Math.max(2, setCount - 1))),
  ];
  const lower = (squat, legPress, calf) => [
    exercise('demo-squat', sets(squat, 5, 3)),
    exercise('demo-legpress', sets(legPress, 10, 3)),
    exercise('demo-calf', sets(calf, 15, 3)),
  ];

  const workouts = [
    workout(28, 18, 'Lower A', 'demo-routine-lower', lower(90, 180, 60)),
    workout(25, 18, 'Upper A', 'demo-routine-upper', upper(60, 50, 55, 15)),
    workout(21, 18, 'Upper A', 'demo-routine-upper', upper(62.5, 52.5, 57.5, 15)),
    // Last leg session: 18 days ago by the time the demo runs.
    workout(18, 18, 'Lower A', 'demo-routine-lower', lower(95, 190, 65)),
    // Row jumps 52.5 -> 85 kg (+62%): load-jump finding.
    workout(14, 18, 'Upper A', 'demo-routine-upper', upper(65, 85, 57.5, 17.5)),
    workout(11, 18, 'Upper A', 'demo-routine-upper', upper(65, 85, 57.5, 17.5)),
    // Curl skipped, overhead press added, two empty bench sets: drift + empty.
    workout(7, 18, 'Upper A', 'demo-routine-upper', [
      exercise('demo-bench', [...sets(65, 8, 3), ...emptySets(2)]),
      exercise('demo-row', sets(85, 10, 3)),
      exercise('demo-lat', sets(57.5, 10, 3)),
      exercise('demo-ohp', sets(30, 10, 2)),
    ]),
    // Double-set marathon: volume outlier versus the Upper A median.
    workout(5, 18, 'Upper A', 'demo-routine-upper', upper(65, 85, 57.5, 17.5, 6)),
    workout(3, 18, 'Upper A', 'demo-routine-upper', upper(65, 85, 57.5, 17.5)),
    // Accidental duplicate one hour later, one exercise, one empty set.
    workout(3, 19, 'Upper A', 'demo-routine-upper', [
      exercise('demo-bench', emptySets(1)),
    ]),
    // Lat pulldown logged as 126.8 "kg" = 57.5 kg × 2.2046: lb/kg mix-up.
    workout(1, 18, 'Upper A', 'demo-routine-upper', upper(65, 85, 126.8, 17.5)),
  ];

  return { workouts, routines: ROUTINES, exerciseTemplates: TEMPLATES, now };
}
