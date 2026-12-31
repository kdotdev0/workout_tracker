<script setup lang="ts">
import { computed } from 'vue';
import { ArrowRight, ChevronDown, CircleCheck, Flame, History, Repeat } from '@lucide/vue';
import { getExercises, plannedSets, workouts, workoutForDate } from '@/domain/programme';
import type { Phase, WorkoutId } from '@/domain/programme-types';
import type { Session } from '@/domain/state';
import { loggedSets, restFor, sessionProgress, weekSummary } from '@/domain/sessions';
import { formatDate, shiftDate, weekFor } from '@/domain/dates';
import { Button } from '@/components/ui/button';
import ExerciseProgress from '@/components/session/ExerciseProgress.vue';
import WorkoutExerciseList from '@/components/plan/WorkoutExerciseList.vue';
import MuscleMap from '@/components/MuscleMap.vue';
import WeekStrip from '@/components/WeekStrip.vue';

const props = defineProps<{
  date: string;
  today: string;
  workoutId: WorkoutId | null;
  phase: Phase;
  readyForBaseline: boolean;
  missed: WorkoutId | null;
  moved: { workoutId: WorkoutId; day: string } | null;
  weekPlan: Map<string, WorkoutId | null>;
  skippedDates: Set<string>;
  backupDays: number | 'never' | null;
  restMinutes: number | null;
  session: Session | null;
  completed: Session | null;
  doneDates: Set<string>;
  busy: boolean;
  sessions: Session[];
  lighterStart: string | null;
  lighterDue: { reason: 'weeks' } | { reason: 'stalled'; count: number } | null;
}>();
const emit = defineEmits<{
  date: [value: string];
  workout: [value: WorkoutId | null];
  start: [];
  skip: [];
  cancel: [];
  swap: [exerciseId: string];
  supplements: [];
  history: [];
  settings: [];
  lighterStart: [];
  lighterEnd: [];
  lighterSnooze: [];
}>();

/** Why a training day is free: its workout is on an earlier day of this week. */
const doneEarly = computed(() => {
  const id = workoutForDate(props.date);
  if (!id || props.workoutId) return null;
  const day = [...props.weekPlan].find(([day, other]) => day < props.date && other === id)?.[0];
  return day ? { id, day } : null;
});
const workout = computed(() => (props.workoutId ? workouts[props.workoutId] : null));
// An active draft wins; otherwise a finished session shows what was actually done.
const shown = computed(() => props.session ?? props.completed);
const exercises = computed(
  () =>
    shown.value?.exercises.map((entry) => entry.exercise) ??
    (props.workoutId ? getExercises(props.workoutId, props.phase, !!props.lighterStart) : []),
);
const lighterEnd = computed(
  () =>
    props.lighterStart &&
    formatDate(shiftDate(props.lighterStart, 6), {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }),
);
const week = computed(() => weekSummary(props.sessions, props.date));
const weekLabel = computed(() =>
  weekFor(props.date).includes(props.today) ? 'This week' : 'That week',
);
const light = computed(() => (shown.value ? !!shown.value.light : !!props.lighterStart));
const totalSets = computed(() => plannedSets(exercises.value));
const activePhase = computed(() => shown.value?.phase ?? props.phase);
const warmup = computed(() =>
  shown.value
    ? 'For this saved workout, warm up 5 minutes on the bike or rower, then use progressively heavier practice sets for its first exercise and any unfamiliar loaded movements. Follow the saved exercise setup cues; warm-ups stay well away from failure.'
    : workout.value?.warmup,
);
const muscleFocus = computed(() => ({
  primary: [...new Set(exercises.value.flatMap((exercise) => exercise.primary))],
  supporting: [...new Set(exercises.value.flatMap((exercise) => exercise.supporting))],
}));
const progress = computed(() => (shown.value ? sessionProgress(shown.value) : null));
const done = computed(() => !props.session && props.completed !== null);
const skipped = computed(() => props.skippedDates.has(props.date));
const future = computed(() => props.date > props.today);
/** Single highest-priority reminder for the plan card, shown below the main action. */
const notice = computed(() => {
  if (props.moved) return 'moved' as const;
  if (props.missed) return 'missed' as const;
  if (props.lighterStart) return 'lighterStart' as const;
  if (props.lighterDue) return 'lighterDue' as const;
  if (workout.value && props.readyForBaseline && !shown.value) return 'baseline' as const;
  if (props.backupDays !== null) return 'backup' as const;
  return null;
});
// Swaps live on today's workout, so only before its sets are logged and never on a preview.
function canSwap(exerciseId: string) {
  if (!workout.value || done.value || future.value || props.busy) return false;
  return !props.session?.exercises.find((entry) => entry.exercise.id === exerciseId)?.logs.length;
}
const swappableIds = computed(
  () =>
    new Set(
      exercises.value.filter((exercise) => canSwap(exercise.id)).map((exercise) => exercise.id),
    ),
);
// Rough session length: each set plus its rest, and about 40 s to do the set itself.
const minutes = computed(
  () =>
    Math.round(
      exercises.value.reduce(
        (sum, exercise) =>
          sum + exercise.sets * (restFor(exercise, props.restMinutes).seconds + 40),
        0,
      ) / 300,
    ) * 5,
);

function cancelWorkout() {
  const sets = props.session ? loggedSets(props.session) : 0;
  const text = `Cancel this workout? ${sets === 1 ? 'The set' : `The ${sets} sets`} you logged will be deleted.`;
  if (!sets || window.confirm(text)) emit('cancel');
}

function chooseWorkout(event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  emit('workout', value in workouts ? (value as WorkoutId) : null);
}
</script>

<template>
  <WeekStrip
    :date="date"
    :today="today"
    :plan="weekPlan"
    :done-dates="doneDates"
    :skipped-dates="skippedDates"
    @date="emit('date', $event)"
  />

  <p v-if="week.done" class="text-muted-foreground -mt-2 px-1 text-xs tabular-nums">
    {{ weekLabel }}: {{ week.done }} of {{ week.total }} workouts<template v-if="week.improved">
      · {{ week.improved }} {{ week.improved === 1 ? 'lift' : 'lifts' }} improved</template
    >
  </p>

  <section class="workout-hero">
    <div class="flex flex-col gap-3">
      <div class="flex items-center justify-between gap-3">
        <h2 class="workout-title">{{ workout?.name ?? 'Rest day' }}</h2>
        <p
          v-if="done && progress"
          class="text-success flex items-center gap-1.5 text-xs font-medium"
        >
          <CircleCheck class="size-4" />{{
            progress.done < progress.total ? 'Completed · partial' : 'Completed'
          }}
        </p>
      </div>
      <template v-if="workout">
        <p class="text-muted-foreground text-sm">
          {{ exercises.length }} exercises · {{ totalSets }} working sets · ~{{ minutes }} min
        </p>
        <p class="text-muted-foreground text-xs">
          {{
            activePhase === 'intro'
              ? `Introduction · ${light ? '1 set' : '2 sets'}, 3 RIR`
              : `Full baseline · ${light ? 'half the sets, ' : ''}exercise-specific RIR`
          }}
        </p>
      </template>
      <p v-else class="text-muted-foreground text-sm leading-6">
        <template v-if="doneEarly">
          {{ workouts[doneEarly.id].name }} is on
          {{ formatDate(doneEarly.day, { weekday: 'long' }) }} this week, so this day is free.
        </template>
        Recovery is part of your programme. Supplements stay on track, even today.
      </p>
    </div>
    <div class="flex flex-col gap-4">
      <div v-if="progress && shown" class="flex flex-col gap-2">
        <div class="flex justify-between text-xs font-medium">
          <span>{{ progress.done }} / {{ progress.total }} exercises done</span>
          <span class="text-muted-foreground">{{
            done ? 'Saved to history' : 'Session targets locked'
          }}</span>
        </div>
        <ExerciseProgress :exercises="shown.exercises" />
      </div>
      <p v-if="workout && future" class="text-muted-foreground text-xs leading-5">
        Future date: preview only. Choose today or an earlier date to record actual training.
      </p>
      <template v-if="workout && done">
        <Button
          size="lg"
          class="hero-action is-done w-full justify-between px-5 text-sm font-bold"
          @click="emit('history')"
        >
          View in history<History class="size-5" />
        </Button>
        <Button variant="ghost" :disabled="busy || future" @click="emit('start')">
          Train this session again
        </Button>
      </template>
      <p
        v-else-if="workout && skipped && !session"
        class="text-muted-foreground flex min-h-11 items-center justify-center gap-1 text-sm"
      >
        Skipped {{ date === today ? 'today' : 'this day' }} ·
        <Button
          variant="link"
          size="sm"
          class="h-auto p-0 text-sm"
          :disabled="busy"
          @click="emit('skip')"
          >Undo</Button
        >
      </p>
      <template v-else-if="workout">
        <Button
          size="lg"
          class="hero-action w-full justify-between px-5 text-sm font-bold"
          :disabled="busy || future"
          @click="emit('start')"
        >
          {{ session ? 'Resume workout' : 'Start workout' }}<ArrowRight class="size-5" />
        </Button>
        <!-- Deliberately quiet: an escape hatch, not a suggestion. -->
        <button
          v-if="!session && !future"
          type="button"
          class="text-muted-foreground/70 hover:text-foreground mx-auto -mt-2 min-h-11 px-3 text-xs"
          :disabled="busy"
          @click="emit('skip')"
        >
          Skip {{ date === today ? 'today' : 'this day' }}
        </button>
        <button
          v-else-if="session"
          type="button"
          class="text-muted-foreground hover:text-foreground mx-auto -mt-2 min-h-11 px-3 text-xs"
          :disabled="busy"
          @click="cancelWorkout"
        >
          Cancel workout
        </button>
      </template>
      <Button
        v-else
        size="lg"
        class="hero-action w-full justify-between px-5 text-sm font-bold"
        @click="emit('supplements')"
      >
        Log supplements<ArrowRight class="size-5" />
      </Button>
      <p
        v-if="notice === 'moved' && moved"
        data-plan-notice
        class="bg-secondary rounded-lg px-3 py-2 text-xs leading-5"
      >
        {{ workouts[moved.workoutId].name }} moves to
        {{ formatDate(moved.day, { weekday: 'long' }) }}.
      </p>
      <p
        v-else-if="notice === 'missed' && missed"
        data-plan-notice
        class="bg-secondary flex flex-wrap items-center gap-x-1 rounded-lg px-3 py-2 text-xs leading-5"
      >
        You missed {{ workouts[missed].name }} this week.
        <Button variant="link" size="sm" class="h-auto p-0 text-xs" @click="emit('workout', missed)"
          >Do it today</Button
        >
      </p>
      <p
        v-else-if="notice === 'lighterStart' && lighterStart"
        data-plan-notice
        class="bg-secondary flex flex-wrap items-center gap-x-1 rounded-lg px-3 py-2 text-xs leading-5"
      >
        Lighter week until {{ lighterEnd }}. Same weights, half the sets.
        <Button
          v-if="date === today"
          variant="link"
          size="sm"
          class="h-auto p-0 text-xs"
          @click="emit('lighterEnd')"
          >End early</Button
        >
      </p>
      <p
        v-else-if="notice === 'lighterDue' && lighterDue"
        data-plan-notice
        class="bg-secondary flex flex-wrap items-center gap-x-1 rounded-lg px-3 py-2 text-xs leading-5"
      >
        {{
          lighterDue.reason === 'weeks'
            ? 'Six weeks of steady training.'
            : `${lighterDue.count} lifts have stopped improving.`
        }}
        A lighter week helps you recover.
        <Button variant="link" size="sm" class="h-auto p-0 text-xs" @click="emit('lighterStart')"
          >Start lighter week</Button
        >
        <span aria-hidden="true">·</span>
        <Button
          variant="link"
          size="sm"
          class="text-muted-foreground h-auto p-0 text-xs"
          @click="emit('lighterSnooze')"
          >Not now</Button
        >
      </p>
      <p
        v-else-if="notice === 'baseline'"
        data-plan-notice
        class="bg-secondary flex flex-wrap items-center gap-x-1 rounded-lg px-3 py-2 text-xs leading-5"
      >
        Two weeks of introduction done. Recovering well?
        <Button variant="link" size="sm" class="h-auto p-0 text-xs" @click="emit('settings')"
          >Switch to Full baseline</Button
        >
      </p>
      <p
        v-else-if="notice === 'backup' && backupDays !== null"
        data-plan-notice
        class="bg-secondary flex flex-wrap items-center gap-x-1 rounded-lg px-3 py-2 text-xs leading-5"
      >
        {{ backupDays === 'never' ? 'No backup yet.' : `Last backup ${backupDays} days ago.` }}
        <Button variant="link" size="sm" class="h-auto p-0 text-xs" @click="emit('settings')"
          >Back up now</Button
        >
      </p>
      <!-- Out of the way: only for a missed day or a busy station, not a change of plan. -->
      <details class="group/switch text-xs">
        <summary
          class="text-muted-foreground hover:text-foreground mx-auto flex min-h-11 w-fit items-center gap-1.5 font-medium"
        >
          <Repeat class="size-3.5" />Training on a different day?
        </summary>
        <label class="flex flex-wrap items-center justify-between gap-3 pt-2 text-sm font-medium">
          <span class="text-muted-foreground">Do this workout today</span>
          <select
            :value="workoutId ?? ''"
            :disabled="busy"
            class="border-input bg-background focus-visible:ring-ring/50 h-11 min-w-0 max-w-full rounded-lg border px-3 text-base outline-none focus-visible:ring-3"
            @change="chooseWorkout"
          >
            <option value="">Rest day</option>
            <option v-for="option in workouts" :key="option.id" :value="option.id">
              {{ option.name }}
            </option>
          </select>
        </label>
      </details>
    </div>
  </section>

  <div v-if="workout" class="workout-layout">
    <div class="workout-content flex min-w-0 flex-col gap-5">
      <details class="group border-y">
        <summary class="flex min-h-12 items-center gap-3 text-sm font-medium">
          <Flame class="text-coral size-4" />Warm-up & preparation
          <ChevronDown class="ml-auto size-4 transition-transform group-open:rotate-180" />
        </summary>
        <div class="flex flex-col gap-2 pb-4 text-sm leading-6">
          <p>{{ warmup }}</p>
          <p v-if="activePhase === 'intro'">
            Use 2 working sets at 3 RIR for the introduction. Give each new movement at least two
            exposures. Build toward the full prescription when execution and recovery are
            consistent; phase changes remain your choice in Settings.
          </p>
        </div>
      </details>

      <WorkoutExerciseList
        :exercises="exercises"
        :rest-minutes="restMinutes"
        :swappable-ids="swappableIds"
        :sessions="sessions"
        @swap="emit('swap', $event)"
      />

      <details class="group bg-card surface-edge rounded-2xl px-4">
        <summary class="flex min-h-12 items-center text-sm font-medium">
          Muscle focus
          <ChevronDown class="ml-auto size-4 transition-transform group-open:rotate-180" />
        </summary>
        <div class="pb-4">
          <MuscleMap :primary="muscleFocus.primary" :supporting="muscleFocus.supporting" />
        </div>
      </details>
    </div>
  </div>
</template>
