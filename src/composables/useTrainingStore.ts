import { onUnmounted, shallowRef } from 'vue';
import { emptyState, encodeRescue, type AppState } from '../domain/state';
import { downloadJson } from '../lib/download';
import { WorkoutDatabase } from '../storage/database';
import type { UpdateState } from './training-types';

const UNREADABLE =
  "Your workouts are still on this phone, but the app can't read them. Download a copy so it can be repaired. Don't clear your browser data.";

export function useTrainingStore() {
  const state = shallowRef<AppState>(emptyState());
  const ready = shallowRef(false);
  const busy = shallowRef(false);
  const error = shallowRef('');
  let database: WorkoutDatabase | undefined;
  onUnmounted(() => {
    void database?.close().catch(() => undefined);
  });

  async function load() {
    ready.value = false;
    error.value = '';
    try {
      database ??= new WorkoutDatabase();
      state.value = await database.load();
      ready.value = true;
      // Ask the browser not to clear this data when space runs low; it may silently decline.
      void navigator.storage?.persist?.().catch(() => undefined);
    } catch {
      void database?.close().catch(() => undefined);
      database = undefined;
      error.value = UNREADABLE;
    }
  }

  /** Downloads the saved record without checking it, for when `load` cannot read it. */
  async function rescue() {
    let source: WorkoutDatabase | undefined;
    try {
      source = new WorkoutDatabase();
      downloadJson(encodeRescue(await source.raw()), 'rescue');
      error.value = UNREADABLE; // replaces the message of an earlier failed download
      return true;
    } catch {
      error.value =
        'Your data could not be downloaded. Nothing was changed. Close other Steady tabs and retry. Do not clear browser data.';
      return false;
    } finally {
      void source?.close().catch(() => undefined);
    }
  }

  const update: UpdateState = async (change) => {
    if (!ready.value || busy.value || !database) return false;
    busy.value = true;
    error.value = '';
    try {
      state.value = await database.save(change(structuredClone(state.value)), state.value.revision);
      return true;
    } catch (reason) {
      error.value =
        reason instanceof Error ? reason.message : 'Saving failed. This change was not saved.';
      return false;
    } finally {
      busy.value = false;
    }
  };

  return { state, ready, busy, error, load, rescue, update };
}
