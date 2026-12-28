import { openDB, type IDBPDatabase } from 'idb';
import {
  emptyState,
  encodeBackup,
  fromStored,
  hasFullCopies,
  stateSchema,
  toStored,
  type AppState,
} from '../domain/state';

/** The record as it was before saved workouts were slimmed, kept untouched as a fallback. */
const FULL_COPY = 'state-before-slim';

class RevisionConflict extends Error {
  constructor() {
    super('Another tab changed your records. Reload before saving again; this edit was not saved.');
  }
}

export class WorkoutDatabase {
  private database: Promise<IDBPDatabase>;

  constructor(name = 'steady-workout-v1') {
    this.database = openDB(name, 1, {
      upgrade(database) {
        database.createObjectStore('records');
      },
    });
  }

  /** The saved record exactly as stored, unchecked. */
  async raw(): Promise<unknown> {
    return (await this.database).get('records', 'state');
  }

  async load(): Promise<AppState> {
    const record = await this.raw();
    return record === undefined ? emptyState() : stateSchema.parse(fromStored(record));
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
    const transaction = database.transaction('records', 'readwrite');
    const record = await transaction.store.get('state');
    const current = record === undefined ? emptyState() : stateSchema.parse(fromStored(record));
    if (current.revision !== expectedRevision) {
      transaction.abort();
      await transaction.done.catch(() => undefined);
      throw new RevisionConflict();
    }
    if (hasFullCopies(record) && (await transaction.store.getKey(FULL_COPY)) === undefined) {
      await transaction.store.put(record, FULL_COPY);
    }
    await transaction.store.put(toStored(saved), 'state');
    await transaction.done;
    return saved;
  }

  async close() {
    (await this.database).close();
  }
}
