import { openDB, type IDBPDatabase } from 'idb';
import {
  emptyState,
  encodeBackup,
  fromStored,
  stateSchema,
  toStoredSession,
  type AppState,
  type Session,
} from '../domain/state';

const DB_VERSION = 2;
const RECORDS = 'records';
const SESSIONS = 'sessions';
/** Legacy single-record key from version 1; kept untouched after splitting as a fallback. */
const LEGACY_STATE = 'state';
/** Split app record (everything except `sessions`), paired with one record per workout in `sessions`. */
const APP_META = 'app';

class RevisionConflict extends Error {
  constructor() {
    super('Another tab changed your records. Reload before saving again; this edit was not saved.');
  }
}

function sortOldestFirst(sessions: Session[]): Session[] {
  return [...sessions].sort(
    (first, second) =>
      first.date.localeCompare(second.date) ||
      first.startedAt.localeCompare(second.startedAt) ||
      first.id.localeCompare(second.id),
  );
}

function combineMeta(meta: unknown, sessions: unknown[]): unknown {
  return typeof meta === 'object' && meta !== null
    ? { ...meta, sessions }
    : { app: meta, sessions };
}

export class WorkoutDatabase {
  private database: Promise<IDBPDatabase>;

  constructor(name = 'steady-workout-v1') {
    this.database = openDB(name, DB_VERSION, {
      upgrade(database) {
        if (!database.objectStoreNames.contains(RECORDS)) {
          database.createObjectStore(RECORDS);
        }
        if (!database.objectStoreNames.contains(SESSIONS)) {
          database.createObjectStore(SESSIONS, { keyPath: 'id' });
        }
      },
    });
  }

  /** The saved record(s) exactly as stored, unchecked, combined into one backup-shaped object. */
  async raw(): Promise<unknown> {
    const database = await this.database;
    const transaction = database.transaction([RECORDS, SESSIONS], 'readonly');
    const meta = await transaction.objectStore(RECORDS).get(APP_META);
    if (meta !== undefined) {
      const sessions = await transaction.objectStore(SESSIONS).getAll();
      await transaction.done;
      return combineMeta(meta, sessions);
    }
    const legacy = await transaction.objectStore(RECORDS).get(LEGACY_STATE);
    if (legacy !== undefined) {
      await transaction.done;
      return legacy;
    }
    const sessions = await transaction.objectStore(SESSIONS).getAll();
    await transaction.done;
    return sessions.length > 0 ? { sessions } : undefined;
  }

  async load(): Promise<AppState> {
    const record = await this.raw();
    if (record === undefined) return emptyState();
    const parsed = stateSchema.parse(fromStored(record));
    return { ...parsed, sessions: sortOldestFirst(parsed.sessions) };
  }

  async save(next: AppState, expectedRevision: number): Promise<AppState> {
    const candidate = stateSchema.parse(next);
    const saved = stateSchema.parse({
      ...candidate,
      revision: expectedRevision + 1,
      savedAt: new Date().toISOString(),
    });
    encodeBackup(saved);
    const database = await this.database;
    const transaction = database.transaction([RECORDS, SESSIONS], 'readwrite');
    const recordsStore = transaction.objectStore(RECORDS);
    const sessionsStore = transaction.objectStore(SESSIONS);

    const meta = await recordsStore.get(APP_META);
    const legacy = meta === undefined ? await recordsStore.get(LEGACY_STATE) : undefined;
    const existingSessions = meta !== undefined ? await sessionsStore.getAll() : undefined;
    const currentRecord = meta !== undefined ? combineMeta(meta, existingSessions ?? []) : legacy;
    const current =
      currentRecord === undefined ? emptyState() : stateSchema.parse(fromStored(currentRecord));

    if (current.revision !== expectedRevision) {
      transaction.abort();
      await transaction.done.catch(() => undefined);
      throw new RevisionConflict();
    }

    const nextStoredById = new Map(
      saved.sessions.map((session) => [session.id, toStoredSession(session)] as const),
    );
    const existingById = new Map<string, string>();
    for (const stored of existingSessions ?? []) {
      if (
        typeof stored === 'object' &&
        stored !== null &&
        'id' in stored &&
        typeof stored.id === 'string'
      ) {
        existingById.set(stored.id, JSON.stringify(stored));
      }
    }

    for (const [id, stored] of nextStoredById) {
      if (existingById.get(id) !== JSON.stringify(stored)) {
        await sessionsStore.put(stored);
      }
    }
    for (const id of existingById.keys()) {
      if (!nextStoredById.has(id)) {
        await sessionsStore.delete(id);
      }
    }

    const { sessions: _sessions, ...nextMeta } = saved;
    await recordsStore.put(nextMeta, APP_META);
    await transaction.done;
    return saved;
  }

  async close() {
    (await this.database).close();
  }
}
