import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { recordSet, startSession } from '@/domain/sessions';
import SessionView from './SessionView.vue';

let wrapper: ReturnType<typeof mount> | undefined;

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});

describe('SessionView exercise jumper', () => {
  it('opens a list of exercise names with completion ticks and jumps to the chosen exercise', async () => {
    let session = startSession('upperA', '2026-11-16', 'intro');
    const first = session.exercises[0]!.exercise;
    for (let index = 1; index <= first.sets; index++) {
      session = recordSet(session, first.id, {
        index,
        load: 20,
        reps: first.min,
        effort: 3,
        loggedAt: `2026-11-16T09:0${index}:00.000Z`,
      });
    }

    wrapper = mount(SessionView, {
      attachTo: document.body,
      props: {
        session,
        history: [session],
        restMinutes: null,
        busy: false,
        timerDisplay: '0:00',
        timerDone: false,
        timerVisible: false,
        timerFraction: 0,
      },
    });

    // Resumes at exercise 2 because exercise 1 is complete.
    const trigger = wrapper.get('[data-exercise-jump]');
    expect(trigger.text()).toContain(`Exercise 2 of ${session.exercises.length}`);

    await trigger.trigger('click');

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain('Jump to exercise');

    const items = [...dialog!.querySelectorAll<HTMLButtonElement>('ol button')];
    expect(items).toHaveLength(session.exercises.length);
    // Completed first exercise shows a check icon and "done" for screen readers.
    expect(items[0]!.querySelector('svg')).not.toBeNull();
    expect(items[0]!.textContent).toContain(`${first.sets}/${first.sets} done`);
    // Second exercise is marked current.
    expect(items[1]!.getAttribute('aria-current')).toBe('step');

    // Jump to the fifth exercise.
    const target = session.exercises[4]!.exercise;
    items[4]!.click();
    await flushPromises();

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(wrapper.get('h1').text()).toBe(target.name);
    expect(wrapper.get('[data-exercise-jump]').text()).toContain(
      `Exercise 5 of ${session.exercises.length}`,
    );
  });
});
