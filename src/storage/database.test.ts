import 'fake-indexeddb/auto';
import { openDB, deleteDB } from 'idb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyState, toStored } from '../domain/state';
import { recordSet, startSession } from '../domain/sessions';
import { WorkoutDatabase } from './database';

const opened: WorkoutDatabase[] = [];
const names: string[] = [];
function database(name = `steady-test-${crypto.randomUUID()}`) {
  names.push(name);
  const instance = new WorkoutDatabase(name);
  opened.push(instance);
  return instance;
}
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(opened.splice(0).map((instance) => instance.close()));
  await Promise.all(names.splice(0).map((name) => deleteDB(name)));
});

describe('durable storage', () => {
  it('returns an empty state only for a genuinely new database', async () => {
    expect(await database().load()).toEqual(emptyState());
  });

  it('persists each workout in its own record through closing and reopening', async () => {
    const name = `steady-test-${crypto.randomUUID()}`;
    const first = database(name);
    const session = startSession('upperA', '2026-11-02', 'intro');
    const logged = recordSet(session, session.exercises[0]!.exercise.id, {
      index: 1,
      load: 20,
      reps: 7,
      effort: 3,
      loggedAt: new Date().toISOString(),
    });
    const saved = await first.save({ ...emptyState(), sessions: [logged] }, 0);
    await first.close();

    const raw = await openDB(name);
    expect(await raw.get('records', 'app')).not.toHaveProperty('sessions');
    expect(await raw.get('sessions', logged.id)).toMatchObject({
      id: logged.id,
      date: '2026-11-02',
    });
    expect(JSON.stringify(await raw.get('sessions', logged.id))).not.toContain('"cues"');
    raw.close();

    const reopened = database(name);
    expect(await reopened.load()).toEqual(saved);
    expect((await reopened.load()).sessions[0]!.exercises[0]!.logs[0]!.reps).toBe(7);
  });

  it('splits an old v1 full record into slim per-workout records and keeps the v1 record untouched', async () => {
    const name = `steady-test-${crypto.randomUUID()}`;
    const session = startSession('lowerA', '2026-11-03', 'baseline');
    const old = { ...emptyState(), revision: 4, sessions: [session] };
    const seeded = await openDB(name, 1, { upgrade: (db) => db.createObjectStore('records') });
    await seeded.put('records', old, 'state');
    seeded.close();

    const instance = database(name);
    expect(await instance.load()).toEqual(old);
    const saved = await instance.save(old, 4);

    const raw = await openDB(name);
    expect(await raw.get('records', 'state')).toEqual(old);
    expect(await raw.get('records', 'app')).toMatchObject({ revision: 5 });
    expect(await raw.get('records', 'app')).not.toHaveProperty('sessions');
    expect(JSON.stringify(await raw.get('sessions', session.id))).not.toContain('"cues"');
    expect(await instance.load()).toEqual(saved);

    await instance.save(saved, 5);
    expect(await raw.get('records', 'state')).toEqual(old);
    raw.close();
  });

  it('splits an item-13 v1 slim record on the next save and keeps it untouched as a fallback', async () => {
    const name = `steady-test-${crypto.randomUUID()}`;
    const session = startSession('upperB', '2026-11-05', 'baseline');
    const state = { ...emptyState(), revision: 7, sessions: [session] };
    const slimLegacy = toStored(state);
    const seeded = await openDB(name, 1, { upgrade: (db) => db.createObjectStore('records') });
    await seeded.put('records', slimLegacy, 'state');
    seeded.close();

    const instance = database(name);
    expect(await instance.load()).toEqual(state);
    const saved = await instance.save(state, 7);

    const raw = await openDB(name);
    expect(await raw.get('records', 'state')).toEqual(slimLegacy);
    expect(await raw.get('sessions', session.id)).toMatchObject({ id: session.id });
    raw.close();
    expect(await instance.load()).toEqual(saved);
  });

  it('writes only added or changed workouts and deletes removed ones', async () => {
    const name = `steady-test-${crypto.randomUUID()}`;
    const instance = database(name);
    const first = {
      ...startSession('upperA', '2026-11-02', 'intro'),
      startedAt: '2026-11-02T09:00:00.000Z',
    };
    const second = {
      ...startSession('lowerA', '2026-11-03', 'intro'),
      startedAt: '2026-11-03T09:00:00.000Z',
    };
    const initial = await instance.save({ ...emptyState(), sessions: [first, second] }, 0);

    const putSpy = vi.spyOn(IDBObjectStore.prototype, 'put');
    const deleteSpy = vi.spyOn(IDBObjectStore.prototype, 'delete');

    // Update only the second workout: first should not be rewritten.
    const updatedSecond = recordSet(second, second.exercises[0]!.exercise.id, {
      index: 1,
      load: 40,
      reps: 8,
      effort: 3,
      loggedAt: '2026-11-03T09:10:00.000Z',
    });
    const afterEdit = await instance.save(
      { ...initial, sessions: [first, updatedSecond] },
      initial.revision,
    );
    const sessionPuts = putSpy.mock.calls.filter(
      ([value]) => typeof value === 'object' && value !== null && 'workoutId' in value,
    );
    expect(sessionPuts).toHaveLength(1);
    expect(sessionPuts[0]![0]).toMatchObject({ id: second.id });
    expect(deleteSpy).not.toHaveBeenCalled();

    // Remove the first workout: only that id is deleted, second is untouched.
    putSpy.mockClear();
    deleteSpy.mockClear();
    const afterDelete = await instance.save(
      { ...afterEdit, sessions: [updatedSecond] },
      afterEdit.revision,
    );
    const sessionPutsAfterDelete = putSpy.mock.calls.filter(
      ([value]) => typeof value === 'object' && value !== null && 'workoutId' in value,
    );
    expect(sessionPutsAfterDelete).toHaveLength(0);
    expect(deleteSpy).toHaveBeenCalledTimes(1);
    expect(deleteSpy).toHaveBeenCalledWith(first.id);
    expect(await instance.load()).toEqual(afterDelete);
  });

  it('keeps workouts in chronological order across reloads regardless of UUID order', async () => {
    const name = `steady-test-${crypto.randomUUID()}`;
    const instance = database(name);
    const older = {
      ...startSession('upperA', '2026-11-02', 'intro'),
      id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
      startedAt: '2026-11-02T09:00:00.000Z',
    };
    const newer = {
      ...startSession('lowerA', '2026-11-03', 'intro'),
      id: '00000000-0000-4000-8000-000000000000',
      startedAt: '2026-11-03T09:00:00.000Z',
    };
    await instance.save({ ...emptyState(), sessions: [older, newer] }, 0);
    await instance.close();

    const reopened = database(name);
    expect((await reopened.load()).sessions.map((session) => session.id)).toEqual([
      older.id,
      newer.id,
    ]);
  });

  it('rejects stale-tab writes rather than overwriting newer records', async () => {
    const name = `steady-test-${crypto.randomUUID()}`;
    const first = database(name);
    const second = database(name);
    const saved = await first.save(emptyState(), 0);
    await expect(second.save(emptyState(), 0)).rejects.toThrow('Another tab');
    expect(await second.load()).toEqual(saved);
  });

  it('does not reset corrupted saved data and still returns it from raw() for rescue', async () => {
    const name = `steady-test-${crypto.randomUUID()}`;
    const instance = database(name);
    const session = startSession('upperA', '2026-11-02', 'intro');
    await instance.save({ ...emptyState(), sessions: [session] }, 0);

    const raw = await openDB(name);
    await raw.put('records', { schemaVersion: 999, retained: true }, 'app');
    await expect(instance.load()).rejects.toThrow();
    expect(await instance.raw()).toMatchObject({
      schemaVersion: 999,
      retained: true,
      sessions: [expect.objectContaining({ id: session.id })],
    });
    expect(await raw.get('records', 'app')).toEqual({ schemaVersion: 999, retained: true });
    raw.close();
  });

  it('rejects invalid saves and leaves the last successful state intact', async () => {
    const instance = database();
    const saved = await instance.save(emptyState(), 0);
    await expect(instance.save({ ...saved, revision: -1 }, 1)).rejects.toThrow();
    expect(await instance.load()).toEqual(saved);
  });

  it('restores records as a new local revision, not an imported revision', async () => {
    const instance = database();
    const saved = await instance.save(emptyState(), 0);
    const restored = await instance.save({ ...emptyState(), revision: 90 }, saved.revision);
    expect(restored.revision).toBe(2);
  });
});
