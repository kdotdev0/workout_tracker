import { getExercises, workoutForDate, workouts } from './programme';
import { shiftDate, weekFor } from './dates';
import type { Phase, WorkoutId } from './programme-types';
import type { Exercise } from './programme-types';
import { sessionSchema, setSchema, type AppState, type Session, type SetLog } from './state';
import { canonicalExerciseId, LEGACY_ALTERNATIVE_SUFFIX } from './exercise-identity';
import { formatPrescription } from './prescriptions';

/** Sort order for sessions: latest day first, and the latest start first within a day. */
export function newestFirst(first: Session, second: Session): number {
  return second.date.localeCompare(first.date) || second.startedAt.localeCompare(first.startedAt);
}

export function loggedSets(session: Session): number {
  return session.exercises.reduce((sum, entry) => sum + entry.logs.length, 0);
}

/** Safe to replace when switching workouts or changing the default phase. */
export function isUntouchedSession(session: Session): boolean {
  return session.status === 'active' && loggedSets(session) === 0;
}

export function startSession(
  workoutId: WorkoutId,
  date: string,
  phase: Phase,
  light = false,
): Session {
  return sessionSchema.parse({
    ...(light && { light: true }),
    id: crypto.randomUUID(),
    date,
    workoutId,
    phase,
    startedAt: new Date().toISOString(),
    completedAt: null,
    status: 'active',
    exercises: getExercises(workoutId, phase, light).map((exercise) => ({ exercise, logs: [] })),
  });
}

export function recordSet(session: Session, exerciseId: string, input: SetLog): Session {
  if (session.status !== 'active') throw new Error('Completed workouts cannot be edited.');
  const log = setSchema.parse(input);
  if (!session.exercises.some((entry) => entry.exercise.id === exerciseId)) {
    throw new Error('Exercise is not part of this session.');
  }
  return sessionSchema.parse({
    ...session,
    exercises: session.exercises.map((entry) =>
      entry.exercise.id !== exerciseId
        ? entry
        : {
            ...entry,
            logs: [...entry.logs.filter((existing) => existing.index !== log.index), log].sort(
              (first, second) => first.index - second.index,
            ),
          },
    ),
  });
}

/** Compatibility only: older saved alternatives contain display text rather than typed fields. */
function legacyLoadKind(name: string): Exercise['loadKind'] {
  if (/smith/i.test(name)) return 'smith';
  if (/unica|machine/i.test(name)) return 'machine';
  if (/cable/i.test(name)) return 'cable';
  if (/\bDB\b|dumbbell/i.test(name)) return 'dumbbell';
  if (/barbell/i.test(name)) return 'barbell';
  return 'bodyweight';
}

/** New prescriptions are structured. Display-text parsing is confined to older saved sessions. */
export function alternativeOf(exercise: Exercise): Exercise {
  const { name, prescription, note, movement } = exercise.alternative;
  const legacy = movement ? null : /(\d+) × (\d+)–(\d+) (reps|s)(\/side|\/leg)?/.exec(prescription);
  if (!movement && !legacy) throw new Error(`Unreadable alternative prescription: ${prescription}`);
  const details = movement ?? {
    id: canonicalExerciseId(`${exercise.id}${LEGACY_ALTERNATIVE_SUFFIX}`),
    min: Number(legacy![2]),
    max: Number(legacy![3]),
    unit: legacy![4] === 's' ? ('seconds' as const) : ('reps' as const),
    perSide: !!legacy![5],
    loadKind: legacyLoadKind(name),
  };
  return {
    ...exercise,
    ...details,
    name,
    sets: legacy ? Number(legacy[1]) : exercise.sets,
    equipment: name,
    cues: [note],
    alternative: {
      name: exercise.name,
      prescription: formatPrescription(exercise.sets, exercise),
      note: 'The programmed exercise.',
      movement: {
        id: exercise.id,
        min: exercise.min,
        max: exercise.max,
        unit: exercise.unit,
        perSide: exercise.perSide,
        loadKind: exercise.loadKind,
      },
    },
  };
}

export function isSwappedExercise(entry: Session['exercises'][number]): boolean {
  return !!entry.originalExercise || entry.exercise.id.endsWith(LEGACY_ALTERNATIVE_SUFFIX);
}

// The old reverse display string omitted /side even for these unilateral originals.
// Keep this historical metadata separate from future programme changes.
const legacyUnilateralOriginals = new Set([
  'one-arm-cable-overhead-triceps-extension',
  'supported-single-leg-standing-db-calf-raise',
  'db-stationary-split-squat',
  'cable-anti-rotation-press',
]);

function restoreLegacyOriginal(exercise: Exercise): Exercise {
  const id = exercise.id.slice(0, -LEGACY_ALTERNATIVE_SUFFIX.length);
  return {
    ...alternativeOf(exercise),
    id,
    perSide: exercise.alternative.movement?.perSide ?? legacyUnilateralOriginals.has(id),
  };
}

/** Swap an exercise with no sets yet for its alternative, or back to the programmed one. */
export function swapExercise(session: Session, exerciseId: string): Session {
  if (session.status !== 'active') throw new Error('Completed workouts cannot be edited.');
  const entry = session.exercises.find((item) => item.exercise.id === exerciseId);
  if (!entry) throw new Error('Exercise is not part of this session.');
  if (entry.logs.length) throw new Error('Exercises with logged sets cannot be swapped.');
  const legacySwap = exerciseId.endsWith(LEGACY_ALTERNATIVE_SUFFIX);
  // Old swaps did not retain a full original. Recover their saved reverse prescription instead
  // of replacing its sets/reps/RIR with the current template; new swaps restore an exact snapshot.
  const original =
    entry.originalExercise ?? (legacySwap ? restoreLegacyOriginal(entry.exercise) : undefined);
  const next = original
    ? { exercise: original, logs: [] }
    : { exercise: alternativeOf(entry.exercise), originalExercise: entry.exercise, logs: [] };
  return sessionSchema.parse({
    ...session,
    exercises: session.exercises.map((item) => (item === entry ? next : item)),
  });
}

export function finishSession(session: Session, completedAt = new Date().toISOString()): Session {
  if (!loggedSets(session)) {
    throw new Error('Record at least one set before completing a workout.');
  }
  return sessionSchema.parse({
    ...session,
    status: 'completed',
    completedAt,
  });
}

const FORGOTTEN_MS = 6 * 60 * 60 * 1000;

/** Workouts left open with sets logged but nothing new for 6 hours, finished at their last set. */
export function finishForgotten(sessions: readonly Session[], now = Date.now()) {
  const finished: Session[] = [];
  const next = sessions.map((session) => {
    if (session.status !== 'active') return session;
    const last = session.exercises
      .flatMap((entry) => entry.logs.map((log) => log.loggedAt))
      .sort()
      .at(-1);
    if (!last || now - Date.parse(last) < FORGOTTEN_MS) return session;
    const done = finishSession(session, last);
    finished.push(done);
    return done;
  });
  return { sessions: next, finished };
}

/**
 * Each day of the week of `date` with its workout: what was logged, else the template. A workout
 * done on an earlier day of the week frees its own day. One whose day went to a different workout
 * moves to the next free day, from today on. A skipped day keeps the workout it was given, so that
 * one is not booked again.
 */
export function planWeek(
  sessions: readonly Pick<Session, 'date' | 'workoutId' | 'status'>[],
  date: string,
  today: string,
  skipped: readonly string[] = [],
): Map<string, WorkoutId | null> {
  const week = weekFor(date);
  const logged = sessions.filter((session) => week.includes(session.date));
  const plan = new Map(
    week.map((day) => {
      const here = logged.filter((session) => session.date === day);
      const chosen = here.find((session) => session.status === 'active') ?? here.at(-1);
      if (chosen) return [day, chosen.workoutId];
      const usual = workoutForDate(day);
      const early = logged.some((session) => session.workoutId === usual && session.date < day);
      return [day, early ? null : usual];
    }),
  );
  for (const day of week) {
    const displaced = workoutForDate(day);
    if (!displaced || plan.get(day) === displaced) continue;
    if (logged.some((session) => session.workoutId === displaced)) continue;
    const free = week.find(
      (next) => next > day && !plan.get(next) && (next >= today || skipped.includes(next)),
    );
    if (free) plan.set(free, displaced);
  }
  return plan;
}

/** The first scheduled workout earlier this week, since you started, not finished, skipped or moved. */
export function missedWorkout(
  sessions: readonly Session[],
  date: string,
  skipped: readonly string[] = [],
  moved: ReadonlySet<WorkoutId | null> = new Set(),
): WorkoutId | null {
  const started = sessions.map((session) => session.date).sort()[0];
  if (!started) return null;
  const week = weekFor(date);
  const done = new Set(
    sessions
      .filter((session) => session.status === 'completed' && week.includes(session.date))
      .map((session) => session.workoutId),
  );
  return (
    week
      .filter((day) => day >= started && day < date && !skipped.includes(day))
      .map(workoutForDate)
      .find((id) => id !== null && !done.has(id) && !moved.has(id)) ?? null
  );
}

/** Progress counts whole exercises: one is done once all its sets are logged. */
export function isExerciseComplete(entry: Session['exercises'][number]): boolean {
  return entry.logs.length >= entry.exercise.sets;
}

export function sessionProgress(session: Session): { done: number; total: number } {
  return {
    done: session.exercises.filter(isExerciseComplete).length,
    total: session.exercises.length,
  };
}

/** Completed sessions with sets for this exercise, newest first; only earlier ones given a session. */
function exposures(sessions: readonly Session[], exerciseId: string, session?: Session) {
  return sessions
    .filter(
      (candidate) =>
        candidate.status === 'completed' &&
        !candidate.light &&
        (!session || (candidate.id !== session.id && candidate.date <= session.date)),
    )
    .sort(newestFirst)
    .flatMap((candidate) => {
      const entry = candidate.exercises.find(
        (item) => canonicalExerciseId(item.exercise.id) === canonicalExerciseId(exerciseId),
      );
      return entry?.logs.length
        ? [{ date: candidate.date, sets: entry.exercise.sets, logs: entry.logs }]
        : [];
    });
}

export function previousPerformance(
  sessions: readonly Session[],
  session: Session,
  exerciseId: string,
) {
  return exposures(sessions, exerciseId, session)[0] ?? null;
}

const nextStep: Record<Exercise['loadKind'], string> = {
  barbell: 'Try the smallest available plate increase',
  smith: 'Try the smallest available plate increase',
  dumbbell: 'Try the next dumbbell',
  cable: 'Try the next pin',
  machine: 'Try the next pin',
  bodyweight: 'Keep the controlled movement, or use a slightly harder version',
};

interface ProgressionTarget {
  ready: boolean;
  stalled: boolean;
  text: string;
}

/** Top load, then total reps at that load: higher means better. */
function score(logs: SetLog[]): [number, number] {
  const top = bestSet(logs)?.load ?? 0;
  return [
    top,
    logs.filter((log) => (log.load ?? 0) >= top).reduce((sum, log) => sum + log.reps, 0),
  ];
}
const beats = (a: [number, number], b: [number, number]) =>
  a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);

/** Exercises in this session that out-scored their previous completed exposure. */
export function improvedExercises(sessions: readonly Session[], session: Session): string[] {
  return session.exercises
    .filter((entry) => {
      const previous = previousPerformance(sessions, session, entry.exercise.id);
      return entry.logs.length && previous && beats(score(entry.logs), score(previous.logs));
    })
    .map((entry) => entry.exercise.name);
}

/** Programme workouts finished in the week of `date`, and the lifts that improved in them. */
export function weekSummary(sessions: readonly Session[], date: string) {
  const week = weekFor(date);
  const finished = sessions.filter(
    (session) => session.status === 'completed' && week.includes(session.date),
  );
  return {
    done: new Set(finished.map((session) => session.workoutId)).size,
    total: week.filter(workoutForDate).length,
    improved: new Set(finished.flatMap((session) => improvedExercises(sessions, session))).size,
  };
}

/**
 * Progress at the displayed upper rep bound and reserve, after completing the current
 * working-set prescription. Adding sets during a phase change comes before a heavier load.
 * Equipment increments are user-selected, never inferred from body weight or a machine pin.
 */
export function nextTarget(
  sessions: readonly Session[],
  session: Session | undefined,
  exercise: Exercise,
): ProgressionTarget {
  const [last, middle, oldest] = exposures(sessions, exercise.id, session);
  const unit = exercise.unit === 'seconds' ? 'seconds' : exercise.unit;
  const reserveLabel =
    exercise.targetRir + (exercise.unit === 'seconds' ? ' seconds in reserve' : ' RIR');
  if (!last) {
    return {
      ready: false,
      stalled: false,
      text:
        (exercise.loadKind === 'bodyweight'
          ? 'Use a controlled version for '
          : 'Choose a load for ') +
        exercise.min +
        '–' +
        exercise.max +
        ' ' +
        unit +
        ' with about ' +
        reserveLabel +
        '.',
    };
  }
  const goal = exercise.max;
  const top = bestSet(last.logs)!;
  const reserve = Number.parseFloat(exercise.targetRir);
  const consistentLoad = last.logs.every((log) => log.load === top.load);
  const reserveMet = last.logs.every((log) => exercise.unit === 'seconds' || log.effort >= reserve);
  const complete = last.logs.length >= Math.max(last.sets, exercise.sets);
  const ready =
    consistentLoad && complete && reserveMet && last.logs.every((log) => log.reps >= goal);
  const reps = last.logs.map((log) => log.reps).join(' / ');
  const stalled =
    !ready &&
    !!oldest &&
    !beats(score(last.logs), score(oldest.logs)) &&
    !beats(score(middle!.logs), score(oldest.logs));
  let text: string;
  if (ready) {
    text =
      nextStep[exercise.loadKind] +
      '. Every set reached ' +
      goal +
      ' ' +
      unit +
      '. Keep the increase only if you can still reach ' +
      exercise.min +
      ' with ' +
      reserveLabel +
      '.';
  } else if (!reserveMet) {
    text =
      'Prioritise ' +
      reserveLabel +
      '. Reduce the load if needed before adding reps or resistance.';
  } else if (!consistentLoad) {
    text =
      'Last time used mixed loads. Build the working sets at a consistent load before increasing it.';
  } else if (!complete) {
    text =
      'Keep the previous load and complete all ' +
      exercise.sets +
      ' working sets at ' +
      reserveLabel +
      ' before increasing resistance.';
  } else {
    text =
      (top.load === null ? 'Beat ' : 'Same ' + top.load + ' kg, beat ') +
      reps +
      ' by one clean rep while keeping ' +
      reserveLabel +
      '.';
  }
  return { ready, stalled, text };
}

// Estimated one-rep max (Epley) so more reps at the same load also count; reps alone without load.
const strength = (log: SetLog) => (log.load === null ? log.reps : log.load * (1 + log.reps / 30));

/** The strongest set of each of the last `limit` completed sessions, oldest first. */
export function exerciseTrend(sessions: readonly Session[], exerciseId: string, limit = 12) {
  return exposures(sessions, exerciseId)
    .slice(0, limit)
    .reverse()
    .map(({ date, logs }) => {
      const best = logs.reduce((top, log) => (strength(log) > strength(top) ? log : top));
      return { date, best, value: strength(best) };
    });
}

/** Start day of the lighter week covering `date`, if any. Each one lasts seven days. */
export function lighterWeekOf(starts: readonly string[], date: string): string | null {
  return starts.find((start) => start <= date && date < shiftDate(start, 7)) ?? null;
}

/**
 * Suggest a lighter week after six weeks of training, or after three if three or more
 * lifts have stalled. Counted from the first workout or the end of the last lighter week.
 */
export function lighterWeekDue(
  state: AppState,
  today: string,
): { reason: 'weeks' } | { reason: 'stalled'; count: number } | null {
  if (lighterWeekOf(state.lighterWeeks, today)) return null;
  if (state.lighterSnoozedUntil && today < state.lighterSnoozedUntil) return null;
  const last = state.lighterWeeks.toSorted().at(-1);
  const since =
    (last && shiftDate(last, 7)) ??
    state.sessions
      .filter((session) => session.status === 'completed')
      .map((session) => session.date)
      .sort()[0];
  if (!since) return null;
  if (shiftDate(since, 42) <= today) return { reason: 'weeks' };
  if (shiftDate(since, 21) > today) return null;
  const exercises = new Map(
    (Object.keys(workouts) as WorkoutId[])
      .flatMap((id) => getExercises(id, state.settings.phase))
      .map((exercise) => [exercise.id, exercise]),
  );
  const count = [...exercises.values()].filter(
    (exercise) => nextTarget(state.sessions, undefined, exercise).stalled,
  ).length;
  return count >= 3 ? { reason: 'stalled', count } : null;
}

/** Top set: heaviest load, then most reps. Bodyweight sets compare on reps alone. */
export function bestSet(logs: SetLog[]): SetLog | null {
  return logs.reduce<SetLog | null>((best, log) => {
    if (!best) return log;
    const load = log.load ?? 0;
    const bestLoad = best.load ?? 0;
    return load > bestLoad || (load === bestLoad && log.reps > best.reps) ? log : best;
  }, null);
}

function formatReps(log: SetLog): string {
  return log.sides ? `L ${log.sides.left} / R ${log.sides.right}` : String(log.reps);
}

/** Compact set, e.g. "40 kg × 8", "L 10 / R 9" for a bodyweight one-sided set. */
export function shortSet(log: SetLog): string {
  return log.load === null ? formatReps(log) : `${log.load} kg × ${formatReps(log)}`;
}

export function formatSet(log: SetLog, exercise: Exercise): string {
  const reserve = exercise.unit === 'seconds' ? 's reserve' : 'RIR';
  return `${shortSet(log)} ${exercise.unit} · ${log.effort} ${reserve}`;
}

/** Rest between sets: the user's chosen minutes, or the exercise's programme rest. */
export function restFor(
  exercise: Pick<Exercise, 'restSeconds' | 'restLabel'>,
  minutes: number | null,
) {
  return minutes === null
    ? { seconds: exercise.restSeconds, label: exercise.restLabel }
    : { seconds: Math.round(minutes * 60), label: `${minutes} min` };
}
