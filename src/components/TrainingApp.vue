<script setup lang="ts">
import { computed, useTemplateRef, watch } from 'vue';
import {
  CalendarDays,
  CircleAlert,
  Flame,
  History,
  Pill,
  Settings2,
  MoveUpRight,
} from '@lucide/vue';
import { useTrainingApp } from '@/composables/useTrainingApp';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import AppToast from './AppToast.vue';
import UpdatePrompt from './UpdatePrompt.vue';
import WorkoutConfetti from './WorkoutConfetti.vue';
import HistoryView from '@/views/HistoryView.vue';
import PushupsView from '@/views/PushupsView.vue';
import SessionView from '@/views/SessionView.vue';
import SettingsView from '@/views/SettingsView.vue';
import SupplementsView from '@/views/SupplementsView.vue';
import WorkoutPlanView from '@/views/WorkoutPlanView.vue';

const app = useTrainingApp();
const { state, ready, busy, error, view, date, today, timer } = app;
const mainContent = useTemplateRef<HTMLElement>('mainContent');

watch(view, () => mainContent.value?.focus({ preventScroll: true }), { flush: 'post' });

const nav = [
  { view: 'plan', label: 'Plan', icon: CalendarDays },
  { view: 'history', label: 'History', icon: History },
  { view: 'pushups', label: 'Push-ups', icon: Flame },
  { view: 'supplements', label: 'Supplements', icon: Pill },
  { view: 'settings', label: 'Settings', icon: Settings2 },
] as const;
const saveStatus = computed(() => {
  if (busy.value) return 'Saving…';
  if (error.value) return 'Not saved · check below';
  const savedAt = state.value.savedAt;
  if (!savedAt) return 'On-device storage ready';
  const time = new Date(savedAt).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return `Saved on this device · ${time}`;
});

async function recordPushups(day: string, reps: number, onSaved?: () => void) {
  if (await app.addPushups(day, reps)) onSaved?.();
}
</script>

<template>
  <div class="app-shell flex flex-col">
    <a href="#main-content" class="skip-link">Skip to content</a>
    <header
      class="app-header sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 px-5 pb-3"
    >
      <span class="wordmark flex shrink-0 items-center gap-1"
        >steady<MoveUpRight class="text-primary size-5" :stroke-width="3"
      /></span>
      <span
        v-if="ready"
        class="text-muted-foreground flex max-w-44 items-center gap-2 text-right text-xs leading-4"
        role="status"
      >
        <span
          :class="
            cn(
              'size-1.5 shrink-0 rounded-full',
              error ? 'bg-destructive' : busy ? 'bg-coral' : 'bg-muted-foreground',
            )
          "
        />
        {{ saveStatus }}
      </span>
    </header>

    <main
      id="main-content"
      ref="mainContent"
      class="app-main flex w-full flex-1 flex-col gap-5 px-5 outline-none"
      tabindex="-1"
    >
      <section v-if="!ready" class="flex flex-col items-start gap-3 py-16">
        <h1 class="text-2xl font-bold tracking-tight">
          {{ error ? 'Storage needs attention' : 'Opening your training log…' }}
        </h1>
        <p v-if="!error" class="text-muted-foreground">
          Reading your saved records on this device.
        </p>
        <div v-if="error" class="flex flex-wrap gap-2">
          <Button variant="outline" @click="app.load">Retry opening storage</Button>
          <Button variant="outline" @click="app.rescue">Download my data</Button>
        </div>
      </section>

      <template v-else>
        <WorkoutPlanView
          v-if="view === 'plan'"
          :date="date"
          :today="today"
          :workout-id="app.workoutId.value"
          :phase="state.settings.phase"
          :ready-for-baseline="app.readyForBaseline.value"
          :missed="app.missed.value"
          :moved="app.moved.value"
          :week-plan="app.weekPlan.value"
          :skipped-dates="app.skippedDates.value"
          :backup-days="app.backupDays.value"
          :sessions="state.sessions"
          :lighter-start="app.lighterStart.value"
          :lighter-due="app.lighterDue.value"
          :rest-minutes="state.settings.restMinutes"
          :session="app.draft.value"
          :completed="app.completed.value"
          :done-dates="app.doneDates.value"
          :busy="busy"
          @lighter-start="app.startLighterWeek"
          @lighter-end="app.endLighterWeek"
          @lighter-snooze="app.snoozeLighterWeek"
          @date="app.changeDate"
          @workout="app.chooseWorkout"
          @skip="app.toggleSkip"
          @cancel="app.cancelWorkout"
          @start="app.begin"
          @swap="app.swapFromPlan"
          @supplements="view = 'supplements'"
          @history="view = 'history'"
          @settings="view = 'settings'"
        />
        <SessionView
          v-else-if="view === 'session' && app.currentSession.value"
          :key="app.currentSession.value.id"
          :session="app.currentSession.value"
          :history="state.sessions"
          :rest-minutes="state.settings.restMinutes"
          :busy="busy"
          :timer-display="timer.display.value"
          :timer-done="timer.seconds.value === 0"
          :timer-visible="state.timer?.sessionId === app.currentSession.value.id"
          :timer-fraction="app.timerFraction.value"
          @back="view = 'plan'"
          @record="app.saveSet"
          @swap="app.swap"
          @finish="app.finish"
          @stop-timer="app.stopTimer"
          @adjust-timer="app.adjustTimer"
        />
        <HistoryView
          v-else-if="view === 'history'"
          :sessions="state.sessions"
          @resume="app.open"
          @plan="view = 'plan'"
        />
        <PushupsView
          v-else-if="view === 'pushups'"
          :challenge="state.pushups"
          :today="today"
          :busy="busy"
          @start="app.startPushups"
          @add="recordPushups"
          @undo="app.undoPushups"
          @target="app.setPushupTarget"
          @reset="app.resetPushups"
        />
        <SupplementsView
          v-else-if="view === 'supplements'"
          :date="date"
          :today="today"
          :intakes="state.intakes"
          :busy="busy"
          :has-label="app.hasLabel.value"
          @date="app.changeDate"
          @add="app.addIntake"
          @remove="app.removeIntake"
          @settings="view = 'settings'"
        />
        <SettingsView
          v-else-if="view === 'settings'"
          :state="state"
          :busy="busy"
          @settings="app.saveSettings"
          @restore="app.restore"
          @backup="app.markBackedUp"
        />
      </template>

      <Alert v-if="error" variant="destructive" role="alert">
        <CircleAlert />
        <AlertTitle>Not saved / storage unavailable</AlertTitle>
        <AlertDescription>
          <p>{{ error }}</p>
          <Button v-if="ready" variant="link" class="h-auto p-0" @click="app.load"
            >Reload saved records</Button
          >
        </AlertDescription>
      </Alert>
    </main>

    <AppToast :message="app.message.value" @dismiss="app.dismissMessage" />
    <WorkoutConfetti
      v-if="app.celebrating.value"
      :key="app.celebrationKey.value"
      @done="app.dismissCelebration"
    />
    <UpdatePrompt :busy="busy" />

    <!-- Hidden mid-workout so a stray tap cannot leave the session; "Back to plan" exits. -->
    <nav v-if="ready && view !== 'session'" class="app-nav" aria-label="Main navigation">
      <div class="app-nav-links relative grid grid-cols-5">
        <button
          v-for="item in nav"
          :key="item.view"
          :aria-current="view === item.view ? 'page' : undefined"
          :disabled="busy"
          :class="
            cn(
              'nav-item flex flex-col items-center justify-center font-medium',
              'focus-visible:ring-ring/60 outline-none focus-visible:ring-2 focus-visible:ring-inset',
            )
          "
          @click="view = item.view"
        >
          <span class="flex items-center justify-center">
            <component
              :is="item.icon"
              class="size-5"
              :stroke-width="view === item.view ? 2.4 : 1.8"
            /> </span
          >{{ item.label }}
        </button>
      </div>
    </nav>
  </div>
</template>
