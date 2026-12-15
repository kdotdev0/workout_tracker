<script setup lang="ts">
import { computed } from 'vue';
import { Check, ChevronDown, ChevronLeft, ChevronRight, Minus } from '@lucide/vue';
import { formatDate, shiftDate, weekFor } from '@/domain/dates';
import { workouts } from '@/domain/programme';
import type { WorkoutId } from '@/domain/programme-types';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const props = defineProps<{
  date: string;
  today: string;
  plan: Map<string, WorkoutId | null>;
  doneDates: Set<string>;
  skippedDates?: Set<string>;
}>();
const emit = defineEmits<{ date: [value: string] }>();

const days = computed(() =>
  weekFor(props.date).map((day) => {
    const workout = props.plan.get(day);
    return {
      day,
      selected: day === props.date,
      today: day === props.today,
      done: props.doneDates.has(day),
      skipped: !!props.skippedDates?.has(day),
      workout: workout ? workouts[workout].name : null,
    };
  }),
);
</script>

<template>
  <section class="week-strip flex flex-col gap-4">
    <div class="flex flex-wrap items-end justify-between gap-3">
      <!-- The title is the date picker: a transparent native input sits on top of it. -->
      <div
        class="has-focus-visible:ring-ring/60 relative -ml-1 flex min-h-11 min-w-0 max-w-full items-center rounded-lg px-1 has-focus-visible:ring-2"
      >
        <h1 class="page-heading flex flex-wrap items-center">
          {{ formatDate(date, { weekday: 'short' })
          }}<span class="text-muted-foreground mx-2 font-normal">/</span
          >{{ formatDate(date, { day: 'numeric', month: 'short' }) }}
          <ChevronDown class="text-muted-foreground ml-1 size-5" aria-hidden="true" />
        </h1>
        <input
          type="date"
          aria-label="Choose date"
          :value="date"
          class="absolute inset-0 size-full cursor-pointer opacity-0"
          @change="emit('date', ($event.target as HTMLInputElement).value)"
        />
      </div>
      <div class="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon-lg"
          aria-label="Previous week"
          @click="emit('date', shiftDate(date, -7))"
        >
          <ChevronLeft class="size-5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-lg"
          aria-label="Next week"
          @click="emit('date', shiftDate(date, 7))"
        >
          <ChevronRight class="size-5" />
        </Button>
      </div>
    </div>

    <div
      class="week-grid bg-card surface-edge grid grid-cols-7 gap-[4px] rounded-xl p-[6px]"
      aria-label="Week dates"
    >
      <button
        v-for="item in days"
        :key="item.day"
        :aria-pressed="item.selected"
        :aria-label="`${formatDate(item.day, { weekday: 'long', day: 'numeric', month: 'long' })}${item.workout ? `, ${item.workout}` : ', rest day'}${item.done ? ', completed' : item.skipped ? ', skipped' : ''}`"
        :class="
          cn(
            'flex min-h-16 flex-col items-center justify-center gap-1 rounded-lg border border-transparent text-xs transition-colors',
            'focus-visible:ring-ring/60 outline-none focus-visible:ring-2',
            item.selected
              ? 'bg-secondary text-primary'
              : 'hover:bg-secondary text-muted-foreground',
            item.today && !item.selected && 'border-primary/50 text-foreground',
          )
        "
        @click="emit('date', item.day)"
      >
        <span class="week-day-short text-xs">{{ formatDate(item.day, { weekday: 'short' }) }}</span>
        <span class="week-day-narrow text-xs" aria-hidden="true">{{
          formatDate(item.day, { weekday: 'narrow' })
        }}</span>
        <strong class="font-display text-[22px] leading-none font-semibold tabular-nums">{{
          Number(item.day.slice(-2))
        }}</strong>
        <Check v-if="item.done" class="text-success size-3.5" />
        <Minus v-else-if="item.skipped" class="text-muted-foreground size-3.5" />
        <span
          v-else
          :class="
            cn(
              'size-1.5 rounded-full',
              item.workout ? (item.selected ? 'bg-primary' : 'bg-primary/70') : 'bg-transparent',
            )
          "
        />
      </button>
    </div>
  </section>
</template>
