import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import WorkoutPlanView from './WorkoutPlanView.vue';
import type { WorkoutId } from '@/domain/programme-types';

function baseProps() {
  return {
    date: '2026-11-17',
    today: '2026-11-17',
    workoutId: 'lowerA' as WorkoutId | null,
    phase: 'intro' as const,
    readyForBaseline: false,
    missed: null as WorkoutId | null,
    moved: null as { workoutId: WorkoutId; day: string } | null,
    weekPlan: new Map<string, WorkoutId | null>([
      ['2026-11-16', 'upperA'],
      ['2026-11-17', 'lowerA'],
      ['2026-11-18', null],
      ['2026-11-19', 'upperB'],
      ['2026-11-20', 'lowerB'],
      ['2026-11-21', null],
      ['2026-11-22', null],
    ]),
    skippedDates: new Set<string>(),
    backupDays: null as number | 'never' | null,
    restMinutes: null,
    session: null,
    completed: null,
    doneDates: new Set<string>(),
    busy: false,
    sessions: [],
    lighterStart: null as string | null,
    lighterDue: null as { reason: 'weeks' } | { reason: 'stalled'; count: number } | null,
  };
}

describe('WorkoutPlanView reminders', () => {
  it('shows only one reminder at a time, below the Start button, in priority order', async () => {
    const wrapper = mount(WorkoutPlanView, {
      props: {
        ...baseProps(),
        moved: { workoutId: 'lowerA', day: '2026-11-18' },
        missed: 'upperA',
        lighterStart: '2026-11-16',
        lighterDue: { reason: 'weeks' },
        readyForBaseline: true,
        backupDays: 'never',
      },
    });

    const startButton = wrapper.get('button.hero-action');
    const notice = wrapper.get('[data-plan-notice]');
    expect(wrapper.findAll('[data-plan-notice]')).toHaveLength(1);
    expect(
      startButton.element.compareDocumentPosition(notice.element) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(notice.text()).toContain('Lower A moves to Wednesday.');

    await wrapper.setProps({ moved: null });
    expect(wrapper.findAll('[data-plan-notice]')).toHaveLength(1);
    expect(wrapper.get('[data-plan-notice]').text()).toContain('You missed Upper A this week.');

    await wrapper.setProps({ missed: null });
    expect(wrapper.findAll('[data-plan-notice]')).toHaveLength(1);
    expect(wrapper.get('[data-plan-notice]').text()).toContain('Lighter week until');

    await wrapper.setProps({ lighterStart: null });
    expect(wrapper.findAll('[data-plan-notice]')).toHaveLength(1);
    expect(wrapper.get('[data-plan-notice]').text()).toContain('Six weeks of steady training.');

    await wrapper.setProps({ lighterDue: null });
    expect(wrapper.findAll('[data-plan-notice]')).toHaveLength(1);
    expect(wrapper.get('[data-plan-notice]').text()).toContain('Two weeks of introduction done.');

    await wrapper.setProps({ readyForBaseline: false });
    expect(wrapper.findAll('[data-plan-notice]')).toHaveLength(1);
    expect(wrapper.get('[data-plan-notice]').text()).toContain('No backup yet.');

    await wrapper.setProps({ backupDays: null });
    expect(wrapper.findAll('[data-plan-notice]')).toHaveLength(0);
  });
});
