import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { finishSession, recordSet, startSession } from '@/domain/sessions';
import ExerciseTrend from './ExerciseTrend.vue';

function done(date: string, load: number, reps: number) {
  const session = startSession('upperA', date, 'intro');
  const id = session.exercises[0]!.exercise.id;
  return finishSession(
    recordSet(session, id, { index: 1, load, reps, effort: 3, loggedAt: `${date}T10:00:00Z` }),
  );
}

describe('ExerciseTrend', () => {
  const id = startSession('upperA', '2026-11-02', 'intro').exercises[0]!.exercise.id;

  it('stays hidden until there are two sessions to compare', () => {
    const wrapper = mount(ExerciseTrend, {
      props: { sessions: [done('2026-11-02', 20, 8)], exerciseId: id },
    });
    expect(wrapper.find('svg').exists()).toBe(false);
  });

  it('labels the first and latest best sets and the change', () => {
    const wrapper = mount(ExerciseTrend, {
      props: { sessions: [done('2026-11-02', 20, 8), done('2026-11-09', 25, 8)], exerciseId: id },
    });
    expect(wrapper.text()).toContain('Best set, last 2 sessions');
    expect(wrapper.text()).toContain('+25%');
    expect(wrapper.text()).toContain('20 kg × 8');
    expect(wrapper.get('svg').attributes('aria-label')).toContain('25 kg × 8');
    expect(wrapper.findAll('circle')).toHaveLength(2);
  });
});
