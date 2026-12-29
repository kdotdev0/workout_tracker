import { z } from 'zod';
import { validDate } from './dates';
import { MAX_PUSHUPS_PER_ENTRY } from './limits';
import { alternativeOf, restoreLegacyOriginal, workouts } from './programme';
import { LEGACY_ALTERNATIVE_SUFFIX } from './exercise-identity';
import { formatPrescription } from './prescriptions';

const date = z.string().refine(validDate, 'Invalid local calendar date');
const timestamp = z.iso.datetime();
const text = z.string().min(1).max(1000);
const positive = z.number().finite().positive().max(10000);
const nullableNutrition = z.number().finite().nonnegative().max(10000).nullable();
export const workoutIdSchema = z.enum(['upperA', 'lowerA', 'upperB', 'lowerB']);
export const phaseSchema = z.enum(['intro', 'baseline']);
const unitSchema = z.enum(['reps', 'cycles', 'seconds']);
const loadKindSchema = z.enum(['barbell', 'smith', 'dumbbell', 'cable', 'machine', 'bodyweight']);
export const movementSchema = z
  .strictObject({
    id: text,
    min: positive,
    max: positive,
    unit: unitSchema,
    perSide: z.boolean(),
    loadKind: loadKindSchema,
  })
  .refine((movement) => movement.min <= movement.max, 'Invalid alternative range');

export const exerciseSchema = z
  .strictObject({
    id: text,
    name: text,
    sets: z.number().int().min(1).max(20),
    min: positive,
    max: positive,
    unit: unitSchema,
    perSide: z.boolean(),
    restSeconds: z.number().int().min(1).max(3600),
    restLabel: text,
    targetRir: text,
    loadKind: loadKindSchema,
    equipment: text,
    primary: z.array(text).max(30),
    supporting: z.array(text).max(30),
    cues: z.array(text).max(30),
    alternative: z.strictObject({
      name: text,
      prescription: text,
      note: z.string().max(2000),
      // Optional only for saves made before alternatives had structured prescriptions.
      movement: movementSchema.optional(),
    }),
  })
  .refine((exercise) => exercise.min <= exercise.max, 'Invalid repetition range');

/** What a saved workout keeps per exercise: who it was and that day's targets. */
const storedExerciseSchema = z.strictObject({
  id: text,
  name: text,
  sets: z.number().int().min(1).max(20),
  min: positive,
  max: positive,
  unit: unitSchema,
  perSide: z.boolean(),
  restSeconds: z.number().int().min(1).max(3600),
  targetRir: text,
  loadKind: loadKindSchema,
});
type Exercise = z.infer<typeof exerciseSchema>;
type StoredExercise = z.infer<typeof storedExerciseSchema>;

let templates: Map<string, Exercise> | undefined;
/** Today's programme and its alternatives, by exercise id: the source of cues, muscles and text. */
function template(id: string): Exercise | undefined {
  if (!templates) {
    const programmed = Object.values(workouts).flatMap((workout) => workout.exercises);
    templates = new Map(programmed.map((exercise) => [exercise.id, exercise]));
    for (const exercise of programmed) {
      const alternative = alternativeOf(exercise);
      if (!templates.has(alternative.id)) templates.set(alternative.id, alternative);
    }
  }
  const found = templates.get(id);
  if (found || !id.endsWith(LEGACY_ALTERNATIVE_SUFFIX)) return found;
  const base = templates.get(id.slice(0, -LEGACY_ALTERNATIVE_SUFFIX.length));
  return base && { ...alternativeOf(base), id };
}

function slimExercise(exercise: Exercise): StoredExercise {
  const { id, name, sets, min, max, unit, perSide, restSeconds, targetRir, loadKind } = exercise;
  return { id, name, sets, min, max, unit, perSide, restSeconds, targetRir, loadKind };
}

/** Saved targets over today's programme text. Retired exercises keep their name and numbers only. */
function expandExercise(record: unknown, original?: unknown): unknown {
  // Saves made before item 13 hold the full exercise; leave those for the full schema to check.
  if (typeof record !== 'object' || record === null || 'cues' in record) return record;
  const saved = storedExerciseSchema.parse(record);
  const { id, min, max, unit, perSide, loadKind } = saved;
  // A swapped-in exercise is rebuilt from its own original: several share one alternative id.
  const swappedFrom = original ? alternativeOf(original as Exercise) : undefined;
  const base = (swappedFrom?.id === id ? swappedFrom : template(id)) ?? {
    restLabel: saved.restSeconds < 60 ? `${saved.restSeconds} s` : `${saved.restSeconds / 60} min`,
    equipment: saved.name,
    primary: [],
    supporting: [],
    cues: [],
    alternative: {
      name: saved.name,
      prescription: '',
      note: '',
      movement: { id, min, max, unit, perSide, loadKind },
    },
  };
  const { movement } = base.alternative;
  return {
    ...base,
    ...saved,
    alternative: {
      ...base.alternative,
      prescription: movement
        ? formatPrescription(saved.sets, movement)
        : base.alternative.prescription,
    },
  };
}

function mapSession(
  session: unknown,
  change: (exercise: never, original?: unknown) => unknown,
): unknown {
  if (typeof session !== 'object' || session === null || !('exercises' in session)) return session;
  const { exercises } = session as { exercises: unknown };
  if (!Array.isArray(exercises)) return session;
  return {
    ...session,
    exercises: exercises.map((entry: Record<string, unknown>) => {
      if (typeof entry !== 'object' || entry === null) return entry;
      const original =
        entry.originalExercise === undefined ? undefined : change(entry.originalExercise as never);
      return {
        ...entry,
        exercise: change(entry.exercise as never, original),
        ...(original !== undefined && { originalExercise: original }),
      };
    }),
  };
}

function mapSessionExercises(
  record: unknown,
  change: (exercise: never, original?: unknown) => unknown,
): unknown {
  if (typeof record !== 'object' || record === null || !('sessions' in record)) return record;
  const { sessions } = record;
  if (!Array.isArray(sessions)) return record;
  return {
    ...record,
    sessions: sessions.map((session) => mapSession(session, change)),
  };
}

/** One workout as written to the phone or a backup file: targets and sets only. */
export function toStoredSession(session: Session): unknown {
  // Old swaps kept their reverse targets only in the alternative's text, which is not stored.
  const normalized = {
    ...session,
    exercises: session.exercises.map((entry) =>
      entry.exercise.id.endsWith(LEGACY_ALTERNATIVE_SUFFIX) && !entry.originalExercise
        ? { ...entry, originalExercise: restoreLegacyOriginal(entry.exercise) }
        : entry,
    ),
  };
  return mapSession(normalized, (exercise: Exercise) => slimExercise(exercise));
}

/** One stored workout with each slim exercise filled in again. */
export function fromStoredSession(record: unknown): unknown {
  return mapSession(record, (exercise: unknown, original) => expandExercise(exercise, original));
}

/** The record as written to the phone or a backup file: sessions keep targets and sets only. */
export function toStored(state: AppState): unknown {
  return {
    ...state,
    sessions: state.sessions.map(toStoredSession),
  };
}

/** A stored record with each slim exercise filled in again, ready for `stateSchema`. */
export function fromStored(record: unknown): unknown {
  return mapSessionExercises(record, (exercise: unknown, original) =>
    expandExercise(exercise, original),
  );
}

const sideReps = z.number().int().min(1).max(3600);
export const setSchema = z.strictObject({
  index: z.number().int().min(1).max(20),
  load: z.number().finite().min(0).max(1000).nullable(),
  /** For one-sided movements this is the weaker side, which sets the pace for progression. */
  reps: z.number().int().min(1).max(3600),
  sides: z.strictObject({ left: sideReps, right: sideReps }).optional(),
  effort: z.number().finite().min(0).max(120),
  loggedAt: timestamp,
});

const sessionExerciseSchema = z
  .strictObject({
    exercise: exerciseSchema,
    // Retained on new swaps so reversing one never consults a newer programme template.
    originalExercise: exerciseSchema.optional(),
    logs: z.array(setSchema).max(20),
  })
  .superRefine(({ exercise, logs }, context) => {
    if (new Set(logs.map((log) => log.index)).size !== logs.length) {
      context.addIssue({ code: 'custom', message: 'Duplicate set number' });
    }
    for (const log of logs) {
      if (log.index > exercise.sets || (exercise.unit !== 'seconds' && log.effort > 10)) {
        context.addIssue({ code: 'custom', message: 'Set does not match its prescription' });
      }
      if (
        log.sides &&
        (!exercise.perSide || log.reps !== Math.min(log.sides.left, log.sides.right))
      ) {
        context.addIssue({ code: 'custom', message: 'Side reps do not match the set' });
      }
      if (exercise.loadKind !== 'bodyweight' && log.load === null) {
        context.addIssue({ code: 'custom', message: 'Loaded movements need a recorded load' });
      }
    }
  });

export const sessionSchema = z
  .strictObject({
    id: z.uuid(),
    date,
    workoutId: workoutIdSchema,
    phase: phaseSchema,
    startedAt: timestamp,
    completedAt: timestamp.nullable(),
    status: z.enum(['active', 'completed']),
    // Started during a lighter week: fewer sets, kept out of progression comparisons.
    light: z.literal(true).optional(),
    exercises: z.array(sessionExerciseSchema).min(1).max(30),
  })
  .superRefine((session, context) => {
    if ((session.status === 'completed') !== (session.completedAt !== null)) {
      context.addIssue({ code: 'custom', message: 'Invalid completion state' });
    }
    if (
      new Set(session.exercises.map((entry) => entry.exercise.id)).size !== session.exercises.length
    ) {
      context.addIssue({ code: 'custom', message: 'Duplicate session exercise' });
    }
  });

export const CREATINE = 'Optimum Nutrition creatine';

export const intakeSchema = z.strictObject({
  id: z.uuid(),
  date,
  kind: z.enum(['whey', 'creatine']),
  product: text,
  amount: z.number().finite().positive().max(100),
  calories: nullableNutrition,
  protein: nullableNutrition,
  recordedAt: timestamp,
});

const pushupSchema = z.strictObject({
  id: z.uuid(),
  date,
  reps: z.number().int().min(1).max(MAX_PUSHUPS_PER_ENTRY),
  recordedAt: timestamp,
});

export const stateSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    revision: z.number().int().nonnegative(),
    savedAt: timestamp.nullable(),
    settings: z.strictObject({
      phase: phaseSchema,
      // null = each exercise's programme rest. Older saves have no value and get the default.
      restMinutes: z.number().min(0.5).max(10).nullable().default(null),
      whey: z.strictObject({ name: text, calories: nullableNutrition, protein: nullableNutrition }),
    }),
    sessions: z.array(sessionSchema).max(10000),
    intakes: z.array(intakeSchema).max(50000),
    // Older saves have no challenge yet and get an empty, not-started one.
    pushups: z
      .strictObject({
        startDate: date.nullable(),
        dailyTarget: z.number().int().min(1).max(MAX_PUSHUPS_PER_ENTRY),
        // Targets replaced by a later change, oldest first: each applied to days before `until`.
        // Older saves have none, so their past days count against the current target.
        earlierTargets: z
          .array(
            z.strictObject({
              until: date,
              dailyTarget: z.number().int().min(1).max(MAX_PUSHUPS_PER_ENTRY),
            }),
          )
          .max(1000)
          .default([]),
        entries: z.array(pushupSchema).max(100000),
      })
      .default({ startDate: null, dailyTarget: 100, earlierTargets: [], entries: [] }),
    // Days the user chose not to train. Older saves have none.
    skipped: z.array(date).max(10000).default([]),
    // When a backup was last downloaded on this device. Older saves have none.
    lastBackupAt: timestamp.nullable().default(null),
    // Start days of lighter (deload) weeks, and the day "Not now" hides the suggestion until.
    lighterWeeks: z.array(date).max(1000).default([]),
    lighterSnoozedUntil: date.nullable().default(null),
    // Retired body-weight log: accepted from saves made while it existed, then dropped.
    bodyWeights: z
      .unknown()
      .transform(() => undefined)
      .optional(),
    timer: z
      .strictObject({
        sessionId: z.uuid(),
        exerciseId: text,
        endsAt: z.number().int().nonnegative(),
      })
      .nullable(),
  })
  .superRefine((state, context) => {
    for (const records of [state.sessions, state.intakes, state.pushups.entries]) {
      if (new Set(records.map((record) => record.id)).size !== records.length) {
        context.addIssue({ code: 'custom', message: 'Duplicate record ID' });
      }
    }
    const activeKeys = state.sessions
      .filter((session) => session.status === 'active')
      .map((session) => `${session.date}:${session.workoutId}`);
    if (new Set(activeKeys).size !== activeKeys.length) {
      context.addIssue({ code: 'custom', message: 'Duplicate active workout' });
    }
  });

const backupSchema = z.strictObject({
  format: z.literal('steady-backup'),
  exportedAt: timestamp,
  data: stateSchema,
});

export type AppState = z.infer<typeof stateSchema>;
export type Session = z.infer<typeof sessionSchema>;
export type SetLog = z.infer<typeof setSchema>;
export type Intake = z.infer<typeof intakeSchema>;
export type Backup = z.infer<typeof backupSchema>;

export function emptyState(): AppState {
  return {
    schemaVersion: 1,
    revision: 0,
    savedAt: null,
    settings: {
      phase: 'intro',
      restMinutes: null,
      whey: { name: 'Optimum Nutrition whey', calories: null, protein: null },
    },
    sessions: [],
    intakes: [],
    pushups: { startDate: null, dailyTarget: 100, earlierTargets: [], entries: [] },
    skipped: [],
    lastBackupAt: null,
    lighterWeeks: [],
    lighterSnoozedUntil: null,
    timer: null,
  };
}

const WEEK = 7 * 24 * 60 * 60 * 1000;

/** Days since the last backup once a finished workout isn't in one and a week has passed. */
export function backupDue(state: AppState, now = Date.now()): number | 'never' | null {
  const last = state.lastBackupAt ? Date.parse(state.lastBackupAt) : null;
  const unsaved = state.sessions.some(
    (session) => session.completedAt && (last === null || Date.parse(session.completedAt) > last),
  );
  if (!unsaved) return null;
  if (last === null) return 'never';
  return now - last >= WEEK ? Math.floor((now - last) / (WEEK / 7)) : null;
}

export const MAX_BACKUP_BYTES = 50_000_000;

function checkBackupSize(contents: string) {
  if (new TextEncoder().encode(contents).length > MAX_BACKUP_BYTES)
    throw new Error('The supported backup capacity is 50 MB. No records were changed.');
}

export function parseBackup(contents: string): Backup {
  checkBackupSize(contents);
  const backup: unknown = JSON.parse(contents);
  return backupSchema.parse(
    typeof backup === 'object' && backup !== null && 'data' in backup
      ? { ...backup, data: fromStored(backup.data) }
      : backup,
  );
}

/** Backup file around a record the app cannot read, so a fixed version can still restore it. */
export function encodeRescue(record: unknown): string {
  if (record === undefined) throw new Error('No saved record');
  return JSON.stringify(
    { format: 'steady-backup', exportedAt: new Date().toISOString(), data: record },
    null,
    2,
  );
}

export function encodeBackup(state: AppState): string {
  const backup = backupSchema.parse({
    format: 'steady-backup',
    exportedAt: new Date().toISOString(),
    data: state,
  });
  const contents = JSON.stringify({ ...backup, data: toStored(backup.data) }, null, 2);
  checkBackupSize(contents);
  return contents;
}
