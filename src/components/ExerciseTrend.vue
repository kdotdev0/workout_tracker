<script setup lang="ts">
import { computed } from 'vue';
import { formatDate } from '@/domain/dates';
import { exerciseTrend, shortSet } from '@/domain/sessions';
import type { Session } from '@/domain/state';

const props = defineProps<{ sessions: Session[]; exerciseId: string }>();

const W = 300;
const H = 64;
const PAD = 6;
const trend = computed(() => exerciseTrend(props.sessions, props.exerciseId));
const day = (date: string) => formatDate(date, { day: 'numeric', month: 'short' });
const points = computed(() => {
  const values = trend.value.map((point) => point.value);
  const low = Math.min(...values);
  const span = Math.max(...values) - low;
  const step = (W - PAD * 2) / Math.max(trend.value.length - 1, 1);
  return trend.value.map((point, index) => ({
    ...point,
    x: PAD + index * step,
    y: span ? H - PAD - ((point.value - low) / span) * (H - PAD * 2) : H / 2,
  }));
});
const first = computed(() => points.value[0]!);
const last = computed(() => points.value.at(-1)!);
const change = computed(() => {
  const percent = Math.round((last.value.value / first.value.value - 1) * 100);
  return percent === 0 ? 'Level' : `${percent > 0 ? '+' : '−'}${Math.abs(percent)}%`;
});
</script>

<template>
  <figure v-if="trend.length > 1" class="flex flex-col gap-1.5">
    <figcaption class="flex items-baseline justify-between gap-2 text-xs">
      <span class="font-medium">Best set, last {{ trend.length }} sessions</span>
      <span class="text-muted-foreground tabular-nums">{{ change }}</span>
    </figcaption>
    <svg
      :viewBox="`0 0 ${W} ${H}`"
      class="text-primary h-auto w-full overflow-visible"
      role="img"
      :aria-label="`From ${day(first.date)} ${shortSet(first.best)} to ${day(last.date)} ${shortSet(last.best)}, ${change}`"
    >
      <polyline
        :points="points.map((point) => `${point.x},${point.y}`).join(' ')"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linejoin="round"
        stroke-linecap="round"
      />
      <circle
        v-for="point in points"
        :key="point.date + point.x"
        :cx="point.x"
        :cy="point.y"
        :r="point === last ? 4.5 : 3"
        fill="currentColor"
        class="stroke-card"
        stroke-width="2"
      >
        <title>{{ day(point.date) }} · {{ shortSet(point.best) }}</title>
      </circle>
    </svg>
    <div class="text-muted-foreground flex justify-between gap-2 text-xs tabular-nums">
      <span>{{ day(first.date) }} · {{ shortSet(first.best) }}</span>
      <span class="text-foreground">{{ day(last.date) }} · {{ shortSet(last.best) }}</span>
    </div>
  </figure>
</template>
