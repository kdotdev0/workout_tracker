import { computed, nextTick, onMounted, onUnmounted, shallowRef, watch } from 'vue';
import { useEventListener, useIntervalFn } from '@vueuse/core';
import { localDate, shiftDate, validDate } from '../domain/dates';
import { workoutForDate } from '../domain/programme';
import type { WorkoutId } from '../domain/programme-types';
import {
  finishForgotten,
  isUntouchedSession,
  lighterWeekDue,
  lighterWeekOf,
  missedWorkout,
  planWeek,
} from '../domain/sessions';
import { workouts as programme } from '../domain/programme';
import { backupDue, type AppState, type Session } from '../domain/state';
import { usePushups } from './usePushups';
import { useRestTimer } from './useRestTimer';
import { useTrainingStore } from './useTrainingStore';
import { useWorkoutSessions } from './useWorkoutSessions';
import { useSupplements } from './useSupplements';

type View = 'plan' | 'session' | 'history' | 'pushups' | 'supplements' | 'settings';

/** App shell state and feature wiring. Feature writes live in their own composables. */
export function useTrainingApp() {
  const store = useTrainingStore();
  const { state, update } = store;
  const timer = useRestTimer({ state, update });
  const view = shallowRef<View>('plan');
  const today = shallowRef(localDate());
  const date = shallowRef(today.value);
  const override = shallowRef<WorkoutId | null | undefined>(undefined);
  const sessionId = shallowRef<string | null>(null);
  const message = shallowRef('');
  const celebrating = shallowRef(false);
  const celebrationKey = shallowRef(0);

  // A workout logged on this day wins over the weekly template, so a switch sticks.
  // A switch not started yet already counts, so its effect on the week shows before you commit.
  const weekPlan = computed(() => {
    const chosen =
      override.value && date.value <= today.value
        ? [{ date: date.value, workoutId: override.value, status: 'active' as const }]
        : [];
    return planWeek(
      [...chosen, ...state.value.sessions],
      date.value,
      today.value,
      state.value.skipped,
    );
  });
  const workoutId = computed(() =>
    override.value !== undefined ? override.value : (weekPlan.value.get(date.value) ?? null),
  );
  /** This day's usual workout and the later day it moved to, when another one took its place. */
  const moved = computed(() => {
    const usual = workoutForDate(date.value);
    if (!usual || usual === workoutId.value) return null;
    const day = [...weekPlan.value].find(([day, id]) => day > date.value && id === usual)?.[0];
    return day ? { workoutId: usual, day } : null;
  });
  const sessionsHere = computed(() =>
    state.value.sessions.filter(
      (session) => session.date === date.value && session.workoutId === workoutId.value,
    ),
  );
  const draft = computed(
    () => sessionsHere.value.find((session) => session.status === 'active') ?? null,
  );
  const completed = computed(
    () => sessionsHere.value.findLast((session) => session.status === 'completed') ?? null,
  );
  const doneDates = computed(
    () =>
      new Set(
        state.value.sessions
          .filter((session) => session.status === 'completed')
          .map((session) => session.date),
      ),
  );
  const currentSession = computed(
    () => state.value.sessions.find((session) => session.id === sessionId.value) ?? null,
  );
  // The research plan runs the introduction for about two weeks before full volume.
  const readyForBaseline = computed(() => {
    if (state.value.settings.phase !== 'intro') return false;
    const first = state.value.sessions
      .filter((session) => session.phase === 'intro')
      .map((session) => session.date)
      .sort()[0];
    const finished = state.value.sessions.filter(
      (session) => session.phase === 'intro' && session.status === 'completed',
    ).length;
    // Two weeks on the calendar and about that much actual training.
    return first !== undefined && today.value >= shiftDate(first, 14) && finished >= 6;
  });
  // Today only, before anything is logged: offer a workout skipped earlier this week.
  const skippedDates = computed(() => new Set(state.value.skipped));
  const missed = computed(() => {
    if (date.value !== today.value || skippedDates.value.has(date.value)) return null;
    if (state.value.sessions.some((session) => session.date === date.value)) return null;
    const planned = [...weekPlan.value].filter(
      ([day]) => day >= date.value || skippedDates.value.has(day),
    );
    const id = missedWorkout(
      state.value.sessions,
      date.value,
      state.value.skipped,
      new Set(planned.map(([, id]) => id)),
    );
    return id === workoutId.value ? null : id;
  });
  // Re-checked each calendar day; a quiet nudge on the plan, not a blocker.
  const backupDays = computed(() => (today.value ? backupDue(state.value) : null));
  const lighterStart = computed(() => lighterWeekOf(state.value.lighterWeeks, date.value));
  const lighterDue = computed(() =>
    date.value === today.value ? lighterWeekDue(state.value, today.value) : null,
  );
  let hideMessage: ReturnType<typeof setTimeout> | undefined;
  /** Shows a short confirmation toast that hides itself. */
  function notify(text: string) {
    clearTimeout(hideMessage);
    message.value = text;
    hideMessage = setTimeout(() => (message.value = ''), 3000);
  }
  function dismissMessage() {
    clearTimeout(hideMessage);
    message.value = '';
  }
  function dismissCelebration() {
    celebrating.value = false;
  }

  const pushups = usePushups({ state, today, update, notify });
  const supplements = useSupplements({ state, date, update, notify });
  const workouts = useWorkoutSessions({
    state,
    date,
    workoutId,
    draft,
    currentSession,
    update,
    notify,
    open,
    onFinished: async (session) => {
      celebrating.value = true;
      celebrationKey.value++;
      navigator.vibrate?.([20, 60, 35]);
      view.value = 'history';
      await nextTick();
      notify(`${programme[session.workoutId].name} finished. Nice work.`);
    },
  });

  // Catch midnight while open and refresh immediately when a suspended phone app resumes.
  function refreshCalendarDay() {
    const now = localDate();
    if (document.visibilityState !== 'visible' || now === today.value) return;
    if (date.value === today.value) changeDate(now);
    today.value = now;
  }
  useEventListener(document, 'visibilitychange', () => {
    refreshCalendarDay();
    if (document.visibilityState === 'visible') void closeForgotten();
  });
  useIntervalFn(refreshCalendarDay, 30_000);

  /** On opening the app and on coming back to it: a phone can keep it open for days. */
  async function closeForgotten() {
    const { sessions, finished } = finishForgotten(state.value.sessions);
    if (!finished.length || !(await update((current) => ({ ...current, sessions })))) return;
    // Its logging screen is of no use any more.
    if (view.value === 'session' && finished.some((session) => session.id === sessionId.value)) {
      view.value = 'plan';
      await nextTick(); // let the view change clear the old message first
    }
    notify(
      `Finished ${finished.map((session) => programme[session.workoutId].name).join(', ')} you left open.`,
    );
  }

  onMounted(async () => {
    await store.load();
    await closeForgotten();
  });
  onUnmounted(() => clearTimeout(hideMessage));
  watch(view, () => {
    dismissMessage();
    window.scrollTo({ top: 0, behavior: 'instant' });
  });

  function changeDate(value: string) {
    if (!validDate(value)) return;
    date.value = value;
    override.value = undefined;
  }
  function chooseWorkout(id: WorkoutId | null) {
    override.value = id;
  }
  function open(id: string) {
    sessionId.value = id;
    view.value = 'session';
  }
  // Back to the day's own workout, also when a switched one was cancelled.
  async function cancelWorkout() {
    if (await workouts.cancel()) override.value = undefined;
  }
  async function toggleSkip() {
    const day = date.value;
    const undo = skippedDates.value.has(day);
    if (
      await update((current) => ({
        ...current,
        skipped: undo ? current.skipped.filter((item) => item !== day) : [...current.skipped, day],
      }))
    )
      notify(undo ? 'Skip undone.' : 'Day skipped. Rest well.');
  }
  // Untouched drafts from today on are rebuilt with the new set counts when started.
  async function setLighterWeeks(lighterWeeks: string[], text: string) {
    const day = today.value;
    if (
      await update((current) => ({
        ...current,
        lighterWeeks,
        sessions: current.sessions.filter(
          (session) => !(isUntouchedSession(session) && session.date >= day),
        ),
      }))
    )
      notify(text);
  }
  function startLighterWeek() {
    return setLighterWeeks(
      [...state.value.lighterWeeks, today.value],
      'Lighter week started. Same weights, half the sets.',
    );
  }
  function endLighterWeek() {
    const start = lighterWeekOf(state.value.lighterWeeks, today.value);
    return setLighterWeeks(
      state.value.lighterWeeks.filter((day) => day !== start),
      'Back to your normal sets.',
    );
  }
  async function snoozeLighterWeek() {
    const until = shiftDate(today.value, 7);
    await update((current) => ({ ...current, lighterSnoozedUntil: until }));
  }
  async function rescue() {
    if (await store.rescue()) notify('Download requested. Check Files or Downloads.');
  }
  async function markBackedUp() {
    await update((current) => ({ ...current, lastBackupAt: new Date().toISOString() }));
  }
  async function saveSettings(settings: AppState['settings']) {
    // An untouched draft follows a phase change; drafts with logged sets keep their targets.
    const stale = (session: Session) =>
      isUntouchedSession(session) && session.phase !== settings.phase;
    if (
      await update((current) => ({
        ...current,
        settings,
        sessions: current.sessions.filter((session) => !stale(session)),
      }))
    )
      notify('Settings saved. Logged sets are unchanged.');
  }
  async function restore(imported: AppState) {
    if (await update(() => ({ ...imported, timer: null }))) {
      sessionId.value = null;
      override.value = undefined;
      view.value = 'plan';
      await nextTick(); // let the view change clear the old message first
      notify('Backup restored on this device.');
    }
  }

  return {
    ...store,
    rescue,
    timer,
    view,
    today,
    date,
    workoutId,
    draft,
    completed,
    doneDates,
    currentSession,
    readyForBaseline,
    missed,
    moved,
    weekPlan,
    skippedDates,
    toggleSkip,
    cancelWorkout,
    backupDays,
    markBackedUp,
    lighterStart,
    lighterDue,
    startLighterWeek,
    endLighterWeek,
    snoozeLighterWeek,
    message,
    dismissMessage,
    celebrating,
    celebrationKey,
    dismissCelebration,
    changeDate,
    chooseWorkout,
    open,
    saveSettings,
    restore,
    stopTimer: timer.stop,
    adjustTimer: timer.adjust,
    timerFraction: timer.fraction,
    ...workouts,
    ...supplements,
    ...pushups,
  };
}
