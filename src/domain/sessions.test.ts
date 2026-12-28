import { describe, expect, it } from 'vitest';
import { getExercises, workouts } from './programme';
import { shiftDate } from './dates';
import legacySessions from './__fixtures__/legacy-programme-sessions.json';
import type { WorkoutId } from './programme-types';
import {
  toStored,
  type AppState,
  type Session,
  MAX_BACKUP_BYTES,
  emptyState,
  encodeBackup,
  parseBackup,
  sessionSchema,
} from './state';
import {
  bestSet,
  alternativeOf,
  exerciseTrend,
  lighterWeekDue,
  finishSession,
  finishForgotten,
  improvedExercises,
  missedWorkout,
  planWeek,
  nextTarget,
  previousPerformance,
  recordSet,
  restFor,
  sessionProgress,
  shortSet,
  startSession,
  swapExercise,
  weekSummary,
} from './sessions';

function set(index = 1) {
  return { index, load: 20, reps: 7, effort: 3, loggedAt: new Date().toISOString() };
}

function legacySession(workoutId: 'upperA' | 'lowerB') {
  const saved = legacySessions.find((session) => session.workoutId === workoutId)!;
  return sessionSchema.parse({
    ...saved,
    date: workoutId === 'upperA' ? '2026-11-02' : '2026-11-06',
    status: 'active',
    completedAt: null,
    exercises: saved.exercises.map((entry) => ({ ...entry, logs: [] })),
  });
}

describe('session lifecycle', () => {
  it('snapshots prescriptions and preserves the actual calendar date', () => {
    const session = startSession('upperA', '2026-11-02', 'intro');
    expect(session.date).toBe('2026-11-02');
    expect(sessionProgress(session)).toEqual({ done: 0, total: 10 });
    expect(startSession('upperA', '2026-11-02', 'baseline').exercises[0]!.exercise.sets).toBe(3);
    expect(session.exercises[0]!.exercise.sets).toBe(2);
  });
  it('records and corrects a set without duplicates or mutations', () => {
    const session = startSession('upperA', '2026-11-02', 'intro');
    const exerciseId = session.exercises[0]!.exercise.id;
    const recorded = recordSet(session, exerciseId, set());
    const corrected = recordSet(recorded, exerciseId, { ...set(), reps: 8 });
    expect(corrected.exercises[0]!.logs).toHaveLength(1);
    expect(corrected.exercises[0]!.logs[0]!.reps).toBe(8);
    // An exercise counts once, and only when all its sets are logged.
    expect(sessionProgress(corrected).done).toBe(0);
    expect(sessionProgress(recordSet(corrected, exerciseId, set(2))).done).toBe(1);
  });
  it('rejects invalid set indexes, blank loaded movements and invalid effort', () => {
    const session = startSession('upperA', '2026-11-02', 'intro');
    const exerciseId = session.exercises[0]!.exercise.id;
    for (const bad of [
      { ...set(), index: 3 },
      { ...set(), load: null },
      { ...set(), reps: 0 },
      { ...set(), effort: 11 },
    ]) {
      expect(() => recordSet(session, exerciseId, bad)).toThrow();
    }
    expect(() => recordSet(session, 'not-this-exercise', set())).toThrow();
  });
  it('allows a partial finish but never an empty finish or editing completed sessions', () => {
    const session = startSession('upperA', '2026-11-02', 'intro');
    expect(() => finishSession(session)).toThrow();
    const completed = finishSession(recordSet(session, session.exercises[0]!.exercise.id, set()));
    expect(completed.status).toBe('completed');
    expect(sessionProgress(completed)).toEqual({ done: 0, total: 10 });
    expect(() => recordSet(completed, completed.exercises[0]!.exercise.id, set())).toThrow();
  });
  it('finds previous completed performances, not future dates or drafts', () => {
    const earlier = startSession('upperA', '2026-11-02', 'intro');
    const exerciseId = earlier.exercises[0]!.exercise.id;
    const completed = finishSession(recordSet(earlier, exerciseId, set()));
    const current = startSession('upperA', '2026-11-09', 'intro');
    const future = finishSession(
      recordSet(startSession('upperA', '2026-11-16', 'intro'), exerciseId, set()),
    );
    const state = { ...emptyState(), sessions: [completed, current, future] };
    expect(previousPerformance(state.sessions, current, exerciseId)?.date).toBe('2026-11-02');
  });
  it('does not conflate Smith and dumbbell movements', () => {
    const previous = startSession('upperA', '2026-11-02', 'intro');
    const completed = finishSession(recordSet(previous, previous.exercises[0]!.exercise.id, set()));
    const current = startSession('upperB', '2026-11-05', 'intro');
    expect(previousPerformance([completed], current, current.exercises[0]!.exercise.id)).toBeNull();
  });
  it('still records timed holds kept in older saved sessions', () => {
    const lower = legacySession('lowerB');
    const last = lower.exercises.at(-1)!;
    const older = {
      ...lower,
      exercises: [
        ...lower.exercises.slice(0, -1),
        { ...last, exercise: { ...last.exercise, unit: 'seconds' as const } },
      ],
    };
    const recorded = recordSet(older, last.exercise.id, {
      ...set(),
      load: 0,
      reps: 30,
      effort: 7,
      sides: { left: 30, right: 31 },
    });
    expect(recorded.exercises.at(-1)!.logs[0]!.reps).toBe(30);
  });
});

describe('next-session target', () => {
  // Approved bench prescription in Introduction: 2 sets of 5–8 at 3 RIR.
  function done(date: string, logs: Array<[load: number, reps: number, rir?: number]>) {
    let session = startSession('upperA', date, 'intro');
    const id = session.exercises[0]!.exercise.id;
    for (const [index, [load, reps, rir = 3]] of logs.entries()) {
      session = recordSet(session, id, { ...set(index + 1), load, reps, effort: rir });
    }
    return finishSession(session);
  }
  const target = (history: ReturnType<typeof done>[]) => {
    const current = startSession('upperA', '2026-12-01', 'intro');
    return nextTarget(history, current, current.exercises[0]!.exercise);
  };

  it('names exercises that beat their last session, by load then reps', () => {
    const last = done('2026-11-02', [
      [40, 6],
      [40, 6],
    ]);
    const name = last.exercises[0]!.exercise.name;
    expect(
      improvedExercises(
        [last],
        done('2026-11-09', [
          [40, 6],
          [40, 7],
        ]),
      ),
    ).toEqual([name]);
    expect(improvedExercises([last], done('2026-11-09', [[42.5, 5]]))).toEqual([name]);
    expect(
      improvedExercises(
        [last],
        done('2026-11-09', [
          [40, 6],
          [40, 6],
        ]),
      ),
    ).toEqual([]);
    expect(improvedExercises([], done('2026-11-09', [[40, 6]]))).toEqual([]);
  });

  it('suggests the smallest available increase without guessing plate increments', () => {
    expect(
      target([
        done('2026-11-02', [
          [40, 8],
          [40, 8],
        ]),
      ]),
    ).toMatchObject({
      ready: true,
      stalled: false,
    });
  });
  it('keeps the load when a set is short, grinding or missing', () => {
    for (const logs of [
      [
        [40, 8],
        [40, 5],
      ],
      [
        [40, 8, 3],
        [40, 8, 0],
      ],
      [[40, 8]],
    ] as Array<Array<[number, number, number?]>>) {
      const result = target([done('2026-11-02', logs)]);
      expect(result).toMatchObject({ ready: false });
      expect(result!.text).not.toContain('Try the smallest');
    }
  });
  it('flags a stall when two sessions fail to beat the one before', () => {
    const flat = [
      done('2026-11-02', [
        [40, 5],
        [40, 5],
      ]),
      done('2026-11-09', [
        [40, 5],
        [40, 4],
      ]),
      done('2026-11-16', [
        [40, 5],
        [40, 5],
      ]),
    ];
    expect(target(flat)!.stalled).toBe(true);
    const rising = [
      done('2026-11-02', [
        [40, 5],
        [40, 4],
      ]),
      done('2026-11-09', [
        [40, 5],
        [40, 4],
      ]),
      done('2026-11-16', [
        [40, 5],
        [40, 5],
      ]),
    ];
    expect(target(rising)!.stalled).toBe(false);
  });
  it('uses the displayed upper bound for raises and overhead extensions with no hidden extra reps', () => {
    for (const id of ['db-lateral-raise', 'one-arm-cable-overhead-triceps-extension']) {
      let prior = startSession('upperA', '2026-11-02', 'intro');
      const exercise = prior.exercises.find((entry) => entry.exercise.id === id)!.exercise;
      for (const index of [1, 2]) {
        prior = recordSet(prior, id, { ...set(index), load: 2, reps: exercise.max });
      }
      const completed = finishSession(prior);
      const current = startSession('upperA', '2026-12-01', 'intro');
      const result = nextTarget([completed], current, exercise);
      expect(result.ready).toBe(true);
      expect(result.text).toContain('Every set reached ' + exercise.max);
      expect(result.text).not.toContain(String(exercise.max + 3));
    }
  });

  it('gives capacity-based first-session guidance instead of forcing the lightest load', () => {
    const result = target([]);
    expect(result).toMatchObject({ ready: false, stalled: false });
    expect(result.text).toContain('5–8 reps');
    expect(result.text).toContain('3 RIR');
    expect(result.text).not.toContain('even if it feels easy');
  });

  it('adds the current working sets before suggesting more load after a phase change', () => {
    const prior = done('2026-11-02', [
      [40, 8],
      [40, 8],
    ]);
    const current = startSession('upperA', '2026-12-01', 'baseline');
    const result = nextTarget([prior], current, current.exercises[0]!.exercise);
    expect(result.ready).toBe(false);
    expect(result.text).toContain('all 3 working sets');
  });

  it('requires the displayed compound reserve even when all baseline reps are achieved', () => {
    let prior = startSession('upperA', '2026-11-02', 'baseline');
    const exercise = prior.exercises[0]!.exercise;
    for (const index of [1, 2, 3]) {
      prior = recordSet(prior, exercise.id, { ...set(index), load: 40, reps: 8, effort: 1 });
    }
    const current = startSession('upperA', '2026-12-01', 'baseline');
    const result = nextTarget([finishSession(prior)], current, current.exercises[0]!.exercise);
    expect(result.ready).toBe(false);
    expect(result.text).toContain('Prioritise 2 RIR');
  });

  it('does not increase the top load when later sets used a lighter load', () => {
    const result = target([
      done('2026-11-02', [
        [40, 8],
        [20, 8],
      ]),
    ]);
    expect(result).toMatchObject({ ready: false });
    expect(result!.text).toContain('mixed loads');
  });
});

describe('swapping to the alternative', () => {
  it('restores the saved original prescription after a backup round-trip', () => {
    const session = startSession('upperA', '2026-11-02', 'intro');
    const original = session.exercises[0]!.exercise;
    original.sets = 3;
    original.targetRir = '4';
    const swapped = swapExercise(session, original.id);
    const restored = parseBackup(encodeBackup({ ...emptyState(), sessions: [swapped] }));
    const back = swapExercise(restored.data.sessions[0]!, swapped.exercises[0]!.exercise.id);
    expect(back.exercises[0]!.exercise).toEqual({
      ...original,
      alternative: { ...original.alternative, prescription: '3 × 5–8 reps' },
    });
  });

  it('shares history for the same movement used as a swap and in the regular plan', () => {
    let previous = swapExercise(legacySession('upperA'), 'fixed-handle-pull-up');
    const id = previous.exercises[1]!.exercise.id;
    previous = finishSession(recordSet(previous, id, set()));
    const current = startSession('upperB', '2026-11-05', 'intro');
    expect(previousPerformance([previous], current, 'unica-lat-pulldown')?.date).toBe('2026-11-02');
  });

  it('turns every listed alternative into a loggable exercise', () => {
    for (const id of Object.keys(workouts) as WorkoutId[]) {
      for (const phase of ['intro', 'baseline'] as const) {
        for (const exercise of getExercises(id, phase)) {
          const alt = alternativeOf(exercise);
          expect(alt.sets).toBe(exercise.sets);
          expect(alt.min).toBeLessThanOrEqual(alt.max);
        }
      }
    }
    const [bench, pulldown] = getExercises('upperA', 'baseline');
    expect(alternativeOf(bench!)).toMatchObject({
      name: 'Smith flat bench press',
      loadKind: 'smith',
      min: 5,
      max: 8,
    });
    expect(alternativeOf(pulldown!)).toMatchObject({ loadKind: 'bodyweight' });
  });
  it('swaps an untouched exercise and back, but never one with sets logged', () => {
    const session = startSession('upperA', '2026-11-02', 'intro');
    const id = session.exercises[0]!.exercise.id;
    const swapped = swapExercise(session, id);
    expect(swapped.exercises[0]!.exercise.name).toBe('Smith flat bench press');
    const back = swapExercise(swapped, swapped.exercises[0]!.exercise.id);
    expect(back.exercises[0]!.exercise).toEqual(session.exercises[0]!.exercise);
    expect(() => swapExercise(recordSet(session, id, set()), id)).toThrow();
  });

  it('reads legacy swap IDs without rewriting history or replacing saved reverse targets', () => {
    const session = swapExercise(legacySession('upperA'), 'fixed-handle-pull-up');
    const entry = session.exercises[1]!;
    entry.exercise.id = 'fixed-handle-pull-up~alt';
    delete entry.originalExercise;
    delete entry.exercise.alternative.movement;
    entry.exercise.alternative.prescription = '3 × 5–9 reps';
    entry.exercise.targetRir = '4';
    const saved = parseBackup(encodeBackup({ ...emptyState(), sessions: [session] })).data
      .sessions[0]!;
    const completed = finishSession(recordSet(saved, entry.exercise.id, set()));
    const current = startSession('upperB', '2026-11-05', 'intro');
    expect(previousPerformance([completed], current, 'unica-lat-pulldown')?.date).toBe(
      '2026-11-02',
    );
    const back = swapExercise(saved, entry.exercise.id).exercises[1]!.exercise;
    expect(back).toMatchObject({
      id: 'fixed-handle-pull-up',
      sets: 3,
      min: 5,
      max: 9,
      targetRir: '4',
    });
    expect(saved.exercises[1]!.exercise.id).toBe('fixed-handle-pull-up~alt');
  });

  it('restores both-side logging for an old unilateral exercise with no /side in its reverse text', () => {
    const id = 'db-stationary-split-squat';
    const session = swapExercise(legacySession('lowerB'), id);
    const entry = session.exercises.find((item) => item.originalExercise?.id === id)!;
    delete entry.originalExercise;
    delete entry.exercise.alternative.movement;
    entry.exercise.id = `${id}~alt`;
    entry.exercise.alternative.prescription = '2 × 8–12 reps';
    const restored = swapExercise(session, entry.exercise.id);
    expect(restored.exercises.find((item) => item.exercise.id === id)!.exercise.perSide).toBe(true);
  });
});

describe('rest between sets', () => {
  it('uses the programme rest unless the user picked minutes', () => {
    const exercise = startSession('upperA', '2026-11-02', 'intro').exercises[0]!.exercise;
    expect(restFor(exercise, null)).toEqual({ seconds: 240, label: '3–4 min' });
    expect(restFor(exercise, 1.5)).toEqual({ seconds: 90, label: '1.5 min' });
  });
});

describe('backup validation', () => {
  it('preserves completed and in-progress pre-revision sessions exactly alongside new workouts', () => {
    const saved = legacySessions.map((session) => sessionSchema.parse(session));
    const next = startSession('lowerB', '2026-11-20', 'intro');
    const state = { ...emptyState(), sessions: [...saved, next] };
    const restored = parseBackup(encodeBackup(state)).data;
    expect(restored.schemaVersion).toBe(1);
    expect(restored.settings.phase).toBe('intro');
    const kept = (sessions: Session[]) =>
      (toStored({ ...emptyState(), sessions }) as AppState).sessions;
    expect(kept(restored.sessions.slice(0, 2))).toEqual(kept(saved));
    expect(restored.sessions[1]!.exercises[0]!.exercise.id).toBe('barbell-deadlift');
    expect(restored.sessions[2]!.exercises[0]!.exercise.id).toBe('barbell-romanian-deadlift');
    const resumed = recordSet(restored.sessions[1]!, 'barbell-deadlift', set(2));
    expect(kept([resumed])[0]!.exercises[0]!.exercise).toEqual(
      kept([saved[1]!])[0]!.exercises[0]!.exercise,
    );
    expect(resumed.exercises[0]!.logs).toHaveLength(2);
  });

  it('does not compare the supported single-DB split squat with older two-DB sets', () => {
    const previous = legacySession('lowerB');
    const completed = finishSession(recordSet(previous, 'db-stationary-split-squat', set()));
    const current = startSession('lowerB', '2026-11-20', 'intro');
    expect(
      previousPerformance([completed], current, 'supported-db-stationary-split-squat'),
    ).toBeNull();
  });

  it('continues barbell-RDL history recorded under the old alternative alias', () => {
    const prior = startSession('lowerB', '2026-11-06', 'intro');
    prior.exercises[0]!.exercise.id = 'db-romanian-deadlift~alt';
    const completed = finishSession(recordSet(prior, 'db-romanian-deadlift~alt', set()));
    const current = startSession('lowerB', '2026-11-20', 'intro');
    expect(previousPerformance([completed], current, 'barbell-romanian-deadlift')?.date).toBe(
      '2026-11-06',
    );
  });

  it('still opens saves from the retired body-weight log', () => {
    const old = { ...emptyState(), bodyWeights: [{ date: '2026-11-10', kg: 63 }] };
    expect(parseBackup(encodeBackup(old as never)).data).not.toHaveProperty('bodyWeights');
  });
  it('loads older backups saved before the rest setting existed', () => {
    const { restMinutes: _, ...oldSettings } = emptyState().settings;
    const old = {
      format: 'steady-backup',
      exportedAt: new Date().toISOString(),
      data: { ...emptyState(), settings: oldSettings },
    };
    expect(parseBackup(JSON.stringify(old)).data.settings.restMinutes).toBeNull();
  });
  it('round-trips real records and prescription snapshots', () => {
    const session = startSession('upperA', '2026-11-02', 'intro');
    const state = {
      ...emptyState(),
      sessions: [recordSet(session, session.exercises[0]!.exercise.id, set())],
    };
    expect(parseBackup(encodeBackup(state)).data).toEqual(state);
  });
  it('rejects unsupported versions, invalid dates, duplicate logs and oversized files', () => {
    expect(() => parseBackup('{')).toThrow();
    const backup = JSON.parse(encodeBackup(emptyState()));
    backup.data.schemaVersion = 2;
    expect(() => parseBackup(JSON.stringify(backup))).toThrow();
    expect(() => parseBackup(' '.repeat(MAX_BACKUP_BYTES + 1))).toThrow();
    const session = startSession('upperA', '2026-11-02', 'intro');
    expect(() => sessionSchema.parse({ ...session, date: '2026-02-30' })).toThrow();
    session.exercises[0]!.logs = [set(), set()];
    expect(() => sessionSchema.parse(session)).toThrow();
  });
  it('stores targets and sets only, and fills the rest in again exactly', () => {
    for (const id of Object.keys(workouts) as WorkoutId[]) {
      for (const phase of ['intro', 'baseline'] as const) {
        for (const light of [false, true]) {
          let session = startSession(id, '2026-11-02', phase, light);
          for (const entry of session.exercises.slice(0, 3)) {
            session = swapExercise(session, entry.exercise.id);
          }
          const state = { ...emptyState(), sessions: [session] };
          const stored = JSON.stringify(toStored(state));
          expect(stored).not.toContain('"cues"');
          expect(parseBackup(encodeBackup(state)).data).toEqual(state);
        }
      }
    }
  });
  it('keeps the name and numbers of an exercise no longer in the programme', () => {
    const session = startSession('upperA', '2026-11-02', 'baseline');
    const stored = toStored({ ...emptyState(), sessions: [session] }) as AppState;
    stored.sessions[0]!.exercises[0]!.exercise.id = 'retired-cable-press';
    stored.sessions[0]!.exercises[0]!.exercise.name = 'Retired cable press';
    const backup = JSON.stringify({
      format: 'steady-backup',
      exportedAt: session.startedAt,
      data: stored,
    });
    expect(parseBackup(backup).data.sessions[0]!.exercises[0]!.exercise).toMatchObject({
      id: 'retired-cable-press',
      name: 'Retired cable press',
      sets: 3,
      min: 5,
      max: 8,
      cues: [],
      primary: [],
    });
  });
  it('round-trips a multi-year history larger than the former 5 MB limit', () => {
    const session = startSession('upperA', '2026-11-02', 'intro');
    const completed = finishSession(recordSet(session, session.exercises[0]!.exercise.id, set()));
    const sessions = Array.from({ length: 1200 }, () => ({
      ...completed,
      id: crypto.randomUUID(),
    }));
    const contents = encodeBackup({ ...emptyState(), sessions });
    expect(new TextEncoder().encode(contents).length).toBeGreaterThan(5_000_000);
    expect(parseBackup(contents).data.sessions).toHaveLength(1200);
  });

  it('picks the top set by load, then reps', () => {
    const logs = [
      { ...set(1), load: 40, reps: 8 },
      { ...set(2), load: 42.5, reps: 6 },
      { ...set(3), load: 42.5, reps: 7 },
    ];
    expect(bestSet(logs)).toMatchObject({ index: 3 });
    expect(
      bestSet([
        { ...set(1), load: null, reps: 5 },
        { ...set(2), load: null, reps: 9 },
      ]),
    ).toMatchObject({ index: 2 });
    expect(bestSet([])).toBeNull();
  });

  it('stores both sides of a one-sided set and paces it by the weaker side', () => {
    const session = startSession('lowerA', '2026-11-03', 'intro');
    const sided = session.exercises.find((item) => item.exercise.perSide)!;
    const bilateral = session.exercises.find((item) => !item.exercise.perSide)!;
    const log = { ...set(1), reps: 9, sides: { left: 10, right: 9 } };
    const saved = recordSet(session, sided.exercise.id, log);
    expect(sessionSchema.safeParse(saved).success).toBe(true);
    expect(shortSet(log)).toBe('20 kg × L 10 / R 9');
    expect(shortSet({ ...log, load: null })).toBe('L 10 / R 9');
    expect(() => recordSet(session, sided.exercise.id, { ...log, reps: 10 })).toThrow();
    expect(() => recordSet(session, bilateral.exercise.id, log)).toThrow();
  });
});

describe('forgotten and missed workouts', () => {
  function logged(workoutId: WorkoutId, date: string, at: string) {
    const session = startSession(workoutId, date, 'intro');
    return recordSet(session, session.exercises[0]!.exercise.id, { ...set(), loggedAt: at });
  }

  it('finishes an open workout at its last set once 6 hours pass, never an empty one', () => {
    const open = logged('upperA', '2026-11-16', '2026-11-16T18:00:00.000Z');
    const empty = startSession('lowerA', '2026-11-17', 'intro');
    const early = finishForgotten([open, empty], Date.parse('2026-11-16T23:00:00.000Z'));
    expect(early.finished).toEqual([]);
    const late = finishForgotten([open, empty], Date.parse('2026-11-17T01:00:00.000Z'));
    expect(late.finished.map((session) => session.id)).toEqual([open.id]);
    expect(late.sessions[0]).toMatchObject({
      status: 'completed',
      completedAt: '2026-11-16T18:00:00.000Z',
    });
    expect(late.sessions[1]).toBe(empty);
  });

  it('offers the first workout skipped earlier this week, counting only since you started', () => {
    const upperA = finishSession(logged('upperA', '2026-11-16', '2026-11-16T18:00:00.000Z'));
    expect(missedWorkout([], '2026-11-18')).toBeNull();
    expect(missedWorkout([upperA], '2026-11-18')).toBe('lowerA');
    // Done on a rest day still counts for the week.
    const lowerA = finishSession(logged('lowerA', '2026-11-18', '2026-11-18T18:00:00.000Z'));
    expect(missedWorkout([upperA, lowerA], '2026-11-19')).toBeNull();
    // Started on Wednesday: Monday and Tuesday were before the app.
    const upperB = finishSession(logged('upperB', '2026-11-25', '2026-11-25T18:00:00.000Z'));
    expect(missedWorkout([upperB], '2026-11-26')).toBeNull();
    // A deliberately skipped day is not offered again.
    expect(missedWorkout([upperA], '2026-11-18', ['2026-11-17'])).toBeNull();
  });

  it('moves a displaced workout to the next free day of the week', () => {
    const done = (id: WorkoutId, date: string) =>
      finishSession(logged(id, date, `${date}T18:00:00.000Z`));
    const days = (sessions: Session[], today: string, skipped: string[] = []) => [
      ...planWeek(sessions, today, today, skipped).values(),
    ];
    // Monday missed and done on Tuesday: Tuesday's Lower A goes to Wednesday.
    const tuesday = [done('upperA', '2026-11-17')];
    const moved = ['upperA', 'upperA', 'lowerA', 'upperB', 'lowerB', null, null];
    expect(days(tuesday, '2026-11-17')).toEqual(moved);
    // Wednesday passes too: Saturday is next, and Thursday keeps its own workout.
    expect(days(tuesday, '2026-11-19')).toEqual([
      'upperA',
      'upperA',
      null,
      'upperB',
      'lowerB',
      'lowerA',
      null,
    ]);
    // Skipping the new day drops it; finishing or starting it never books a second day.
    expect(days(tuesday, '2026-11-19', ['2026-11-18'])).toEqual(moved);
    expect(days([...tuesday, done('lowerA', '2026-11-18')], '2026-11-19')).toEqual(moved);
    const started = startSession('lowerA', '2026-11-18', 'intro');
    expect(days([...tuesday, started], '2026-11-18')).toEqual(moved);
    // Two displaced workouts take two different days.
    expect(
      days([done('upperA', '2026-11-19'), done('upperB', '2026-11-20')], '2026-11-20').slice(5),
    ).toEqual(['lowerB', null]);
    expect(
      days([done('upperA', '2026-11-19'), done('lowerA', '2026-11-20')], '2026-11-20').slice(5),
    ).toEqual(['upperB', 'lowerB']);
  });

  it('frees the day of a workout done earlier in the week', () => {
    const days = (sessions: Session[], today: string) => [
      ...planWeek(sessions, today, today).values(),
    ];
    // Thursday's Upper B done on Tuesday: Lower A goes to Wednesday and Thursday is free.
    const early = [startSession('upperB', '2026-11-17', 'intro')];
    const week = ['upperA', 'upperB', 'lowerA', null, 'lowerB', null, null];
    expect(days(early, '2026-11-17')).toEqual(week);
    // Wednesday passes too: the freed Thursday takes it.
    expect(days(early, '2026-11-19')).toEqual([
      'upperA',
      'upperB',
      null,
      'lowerA',
      'lowerB',
      null,
      null,
    ]);
    // Two workouts trade places, and repeating one on its own day still shows it there.
    expect(days([startSession('lowerA', '2026-11-16', 'intro')], '2026-11-16').slice(0, 3)).toEqual(
      ['lowerA', 'upperA', null],
    );
    expect(days([...early, startSession('upperB', '2026-11-19', 'intro')], '2026-11-19')[3]).toBe(
      'upperB',
    );
  });

  it('charts the strongest set of each finished session, oldest first', () => {
    const logged = (date: string, sets: [number, number][]) => {
      let session = startSession('upperA', date, 'intro');
      const id = session.exercises[0]!.exercise.id;
      sets.forEach(([load, reps], index) => {
        session = recordSet(session, id, { ...set(index + 1), load, reps });
      });
      return { id, session };
    };
    const { id, session: first } = logged('2026-11-02', [
      [20, 8],
      [20, 7],
    ]);
    // Same load, more reps still counts as stronger; an open session is left out.
    const second = logged('2026-11-09', [
      [22.5, 5],
      [20, 10],
    ]).session;
    const open = logged('2026-11-16', [[30, 8]]).session;
    const trend = exerciseTrend([finishSession(second), open, finishSession(first)], id);
    expect(trend.map((point) => [point.date, shortSet(point.best)])).toEqual([
      ['2026-11-02', '20 kg × 8'],
      ['2026-11-09', '20 kg × 10'],
    ]);
    expect(trend[1]!.value).toBeGreaterThan(trend[0]!.value);
  });

  it('sums up the week: distinct finished workouts and improved lifts', () => {
    const upperA = (date: string, reps: number) => {
      const session = startSession('upperA', date, 'intro');
      return recordSet(session, session.exercises[0]!.exercise.id, { ...set(), reps });
    };
    const sessions = [
      finishSession(upperA('2026-11-09', 6)),
      finishSession(upperA('2026-11-16', 7)),
      finishSession(upperA('2026-11-18', 8)), // repeated: still one workout and one lift
      upperA('2026-11-19', 9), // unfinished
    ];
    expect(weekSummary(sessions, '2026-11-22')).toEqual({ done: 1, total: 4, improved: 1 });
    expect(weekSummary(sessions, '2026-11-09')).toEqual({ done: 1, total: 4, improved: 0 });
    expect(weekSummary(sessions, '2026-11-23').done).toBe(0);
  });

  describe('lighter week', () => {
    // Upper A once a week, the same 20 kg × 6 on its first three loaded lifts: no progress.
    function flatWeeks(dates: string[], light = false) {
      return dates.map((date) => {
        let session = startSession('upperA', date, 'intro', light);
        const loaded = session.exercises.filter(
          (entry) => entry.exercise.loadKind !== 'bodyweight',
        );
        for (const entry of loaded.slice(0, 3))
          session = recordSet(session, entry.exercise.id, { ...set(), reps: 6 });
        return finishSession(session);
      });
    }

    it('halves the sets at the same prescription, and marks the session', () => {
      const full = getExercises('upperA', 'baseline');
      const light = getExercises('upperA', 'baseline', true);
      expect(light.map((exercise) => exercise.sets)).toEqual(
        full.map((exercise) => Math.ceil(exercise.sets / 2)),
      );
      expect(light[0]!.min).toBe(full[0]!.min);
      expect(light[0]!.alternative.prescription).toMatch(new RegExp(`^${light[0]!.sets} × `));
      expect(getExercises('upperA', 'intro', true).every((exercise) => exercise.sets === 1)).toBe(
        true,
      );
      expect(startSession('upperA', '2026-11-02', 'intro', true).light).toBe(true);
      expect('light' in startSession('upperA', '2026-11-02', 'intro')).toBe(false);
    });

    it('keeps lighter sessions out of targets and progress', () => {
      const [normal] = flatWeeks(['2026-11-02']);
      const [light] = flatWeeks(['2026-11-09'], true);
      const next = startSession('upperA', '2026-11-16', 'intro');
      const id = next.exercises[0]!.exercise.id;
      expect(previousPerformance([normal!, light!], next, id)?.date).toBe('2026-11-02');
      expect(exerciseTrend([normal!, light!], id)).toHaveLength(1);
    });

    it('suggests one after six weeks, or three weeks with three stalled lifts', () => {
      const state = { ...emptyState(), sessions: flatWeeks(['2026-11-02']) };
      expect(lighterWeekDue(state, '2026-12-13')).toBeNull();
      expect(lighterWeekDue(state, '2026-12-14')).toEqual({ reason: 'weeks' });

      const stalled = {
        ...emptyState(),
        sessions: flatWeeks(['2026-11-02', '2026-11-09', '2026-11-16']),
      };
      expect(lighterWeekDue(stalled, '2026-11-22')).toBeNull();
      expect(lighterWeekDue(stalled, '2026-11-23')).toEqual({ reason: 'stalled', count: 3 });
    });

    it('waits while one runs, after "Not now", and counts again from its end', () => {
      const state = { ...emptyState(), sessions: flatWeeks(['2026-11-02']) };
      const today = '2026-12-14';
      expect(lighterWeekDue({ ...state, lighterWeeks: [today] }, shiftDate(today, 6))).toBeNull();
      expect(lighterWeekDue({ ...state, lighterWeeks: [today] }, shiftDate(today, 48))).toBeNull();
      expect(lighterWeekDue({ ...state, lighterWeeks: [today] }, shiftDate(today, 49))).toEqual({
        reason: 'weeks',
      });
      const snoozed = { ...state, lighterSnoozedUntil: shiftDate(today, 7) };
      expect(lighterWeekDue(snoozed, shiftDate(today, 6))).toBeNull();
      expect(lighterWeekDue(snoozed, shiftDate(today, 7))).toEqual({ reason: 'weeks' });
    });
  });
});
