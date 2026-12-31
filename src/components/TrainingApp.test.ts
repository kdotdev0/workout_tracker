import 'fake-indexeddb/auto';
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { deleteDB, openDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TrainingApp from './TrainingApp.vue';
import { finishSession, recordSet, startSession } from '../domain/sessions';
import {
  emptyState,
  encodeBackup,
  fromStored,
  sessionSchema,
  stateSchema,
  toStored,
  type AppState,
  type Session,
} from '../domain/state';
import legacySessions from '../domain/__fixtures__/legacy-programme-sessions.json';
import { WorkoutDatabase } from '../storage/database';

// JSDOM does not implement 2D canvas contexts required by canvas-confetti.
vi.mock('canvas-confetti', () => ({
  default: {
    create: () => Object.assign(() => new Promise<null>(() => {}), { reset: () => undefined }),
  },
}));

const wrappers: VueWrapper[] = [];
const databaseName = 'steady-workout-v1';
beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
});
afterEach(async () => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount();
  await flushPromises();
  await deleteDB(databaseName);
  vi.restoreAllMocks();
  vi.useRealTimers();
});
async function app() {
  const wrapper = mount(TrainingApp);
  wrappers.push(wrapper);
  await vi.waitFor(() => expect(wrapper.text()).toContain('On-device storage ready'));
  return wrapper;
}
function button(wrapper: VueWrapper, label: string) {
  const match = wrapper.findAll('button').find((entry) => entry.text() === label);
  if (!match) throw new Error(`Missing button: ${label}`);
  return match;
}
async function savedData(): Promise<AppState> {
  const database = await openDB(databaseName);
  const meta = await database.get('records', 'app');
  const data =
    meta !== undefined
      ? { ...meta, sessions: await database.getAll('sessions') }
      : await database.get('records', 'state');
  database.close();
  if (data === undefined) return data;
  const parsed = stateSchema.parse(fromStored(data));
  return {
    ...parsed,
    sessions: [...parsed.sessions].sort(
      (first, second) =>
        first.date.localeCompare(second.date) ||
        first.startedAt.localeCompare(second.startedAt) ||
        first.id.localeCompare(second.id),
    ),
  };
}
/** What is kept of a session on the phone: targets and sets, not the programme's text. */
const kept = (session: Session) =>
  (toStored({ ...emptyState(), sessions: [session] }) as AppState).sessions[0];
async function begin(wrapper: VueWrapper, date = '2026-11-02') {
  await wrapper.get('input[type="date"]').setValue(date);
  await button(wrapper, 'Start workout').trigger('click');
  await vi.waitFor(() => expect(wrapper.find('form.set-form').exists()).toBe(true));
}

describe('working app integration', () => {
  it('uses current rep-range hints instead of out-of-range history and preserves the actual logs', async () => {
    let previous = startSession('upperA', '2026-11-02', 'intro');
    const exerciseId = previous.exercises[0]!.exercise.id;
    previous = finishSession(
      recordSet(previous, exerciseId, {
        index: 1,
        load: 20,
        reps: 10,
        effort: 3,
        loggedAt: '2026-11-02T10:00:00Z',
      }),
    );
    const database = await openDB(databaseName, 1, {
      upgrade: (entry) => entry.createObjectStore('records'),
    });
    await database.put('records', { ...emptyState(), sessions: [previous] }, 'state');
    database.close();

    const wrapper = await app();
    await begin(wrapper, '2026-11-09');
    expect(wrapper.text()).toContain('2 × 5–8');
    expect(wrapper.text()).toContain('20 kg × 10');
    expect(wrapper.get<HTMLInputElement>('.set-fields [name="load"]').element.value).toBe('20');
    const reps = wrapper.get<HTMLInputElement>('.set-fields [name="reps"]');
    expect(reps.element.value).toBe('');
    expect(reps.attributes('placeholder')).toBe('5–8');

    await reps.setValue('10');
    await wrapper.get('form.set-form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.get('form.set-form h2').text()).toBe('Record set 2'));
    expect(wrapper.get<HTMLInputElement>('.set-fields [name="reps"]').element.value).toBe('');
    await button(wrapper, 'Edit').trigger('click');
    expect(wrapper.get<HTMLInputElement>('.set-fields [name="reps"]').element.value).toBe('10');
    const saved = await savedData();
    expect(saved.sessions[0]).toEqual(previous);
    expect(saved.sessions[1]!.exercises[0]!.logs[0]!.reps).toBe(10);
  });

  it('connects empty history to the plan and moves keyboard focus into the selected page', async () => {
    const wrapper = mount(TrainingApp, { attachTo: document.body });
    wrappers.push(wrapper);
    await vi.waitFor(() => expect(wrapper.text()).toContain('On-device storage ready'));
    await button(wrapper, 'History').trigger('click');
    expect(document.activeElement).toBe(wrapper.get('main').element);
    expect(wrapper.get('main h1').text()).toBe('Training history');
    await button(wrapper, 'Go to your plan').trigger('click');
    expect(document.activeElement).toBe(wrapper.get('main').element);
    expect(wrapper.get('nav[aria-label="Main navigation"] [aria-current="page"]').text()).toBe(
      'Plan',
    );
    expect(wrapper.find('.workout-hero').exists()).toBe(true);
  });

  it('resumes an old workout unchanged and uses the approved template for the next session', async () => {
    vi.setSystemTime(new Date(2026, 10, 20, 9));
    const sessions = legacySessions.map((session) => sessionSchema.parse(session));
    const database = await openDB(databaseName, 1, {
      upgrade: (entry) => entry.createObjectStore('records'),
    });
    await database.put('records', { ...emptyState(), sessions }, 'state');
    database.close();
    const wrapper = mount(TrainingApp);
    wrappers.push(wrapper);
    // The 13 November workout was left open a week ago: it is finished at its last set, logs intact.
    await vi.waitFor(() => expect(wrapper.text()).toContain('Finished Lower B you left open.'));
    expect(document.querySelector('[data-confetti]')).toBeNull();
    await wrapper.get('input[type="date"]').setValue('2026-11-13');
    expect(wrapper.text()).toContain('Barbell deadlift');
    expect(wrapper.text()).toContain('View in history');
    await wrapper.get('input[type="date"]').setValue('2026-11-20');
    await button(wrapper, 'Start workout').trigger('click');
    await vi.waitFor(() => expect(wrapper.get('main h1').text()).toBe('Barbell Romanian deadlift'));
    // Focus mode: no tab bar mid-workout.
    expect(wrapper.find('nav[aria-label="Main navigation"]').exists()).toBe(false);
    const saved = await savedData();
    expect(kept(saved.sessions[0]!)).toEqual(kept(sessions[0]!));
    expect(kept(saved.sessions[1]!)).toEqual(
      kept({ ...sessions[1]!, status: 'completed', completedAt: '2026-11-13T10:05:00.000Z' }),
    );
    expect(saved.settings.phase).toBe('intro');
    expect(
      saved.sessions
        .at(-1)!
        .exercises.map((entry) => entry.exercise.id)
        .slice(-3),
    ).toEqual(['dip-station-knee-raise', 'db-wrist-curl', 'db-reverse-curl']);
  });

  it('keeps a shared page frame across tabs and workout logging', async () => {
    const wrapper = await app();
    const frame = wrapper.get('main').attributes('class');
    for (const label of ['History', 'Supplements', 'Settings', 'Plan']) {
      await button(wrapper, label).trigger('click');
      expect(wrapper.get('main').attributes('class')).toBe(frame);
      expect(wrapper.findAll('main')).toHaveLength(1);
    }
    await begin(wrapper);
    expect(wrapper.get('main').attributes('class')).toBe(frame);
    expect(wrapper.get('main').classes()).not.toContain('app-main--focused');
  });

  it('shows exercise-specific icons instead of numbered workout badges', async () => {
    const wrapper = await app();
    await wrapper.get('input[type="date"]').setValue('2026-11-02');
    const symbols = wrapper.findAll('summary [data-exercise-icon]');
    expect(symbols).toHaveLength(10);
    expect(symbols[0]!.attributes('data-exercise-icon')).toBe('bench-press');
    expect(symbols[1]!.attributes('data-exercise-icon')).toBe('lat-pulldown');
    expect(symbols.slice(-2).map((symbol) => symbol.attributes('data-exercise-icon'))).toEqual([
      'wrist-curl',
      'wrist-extension',
    ]);
    const summaries = wrapper
      .findAll('summary')
      .filter((summary) => summary.find('[data-exercise-icon]').exists());
    expect(summaries.every((summary) => !/^\d/.test(summary.text()))).toBe(true);
    expect(summaries[0]!.text()).toContain('Barbell bench press');
    expect(summaries[0]!.text()).toContain('2 × 5–8');
    expect(wrapper.find('[data-forearm-separator]').text()).toContain('Forearms');
    expect(
      wrapper.findAll('[data-exercise-group="main"] summary [data-exercise-icon]'),
    ).toHaveLength(8);
    expect(
      wrapper.findAll('[data-exercise-group="forearms"] summary [data-exercise-icon]'),
    ).toHaveLength(2);
  });

  it('marks the forearm finisher subtly in session progress and header without affecting older sessions', async () => {
    const wrapper = await app();
    await begin(wrapper, '2026-11-02');
    const steps = wrapper.findAll('nav[aria-label="Exercises"] button');
    expect(steps).toHaveLength(10);
    expect(steps[8]!.classes()).toContain('is-group-break');
    await steps[8]!.trigger('click');
    expect(wrapper.text()).toContain('Exercise 9 of 10 · Forearms');
  });

  it.each([
    ['2026-11-02', 'video'],
    ['2026-11-06', 'iframe'],
  ])('keeps the %s workout form in place while playing its %s demo', async (date, player) => {
    vi.setSystemTime(new Date(2026, 10, 14, 9));
    const wrapper = await app();
    await begin(wrapper, date);
    const load = wrapper.get('.set-fields input');
    await load.setValue('20');
    const disclosure = wrapper
      .findAll('details')
      .find((details) => details.find('summary').text().includes('How to do it'))!;
    (disclosure.element as HTMLDetailsElement).open = true;
    await disclosure.trigger('toggle');
    await wrapper.get('[data-quick-demo]').trigger('click');
    expect(wrapper.get(player).attributes('src')).toContain(
      player === 'video'
        ? 'demos/barbell-bench-press.mp4'
        : 'https://player.vimeo.com/video/1000189819',
    );
    await button(wrapper, 'Close demo').trigger('click');
    expect(wrapper.find('video').exists()).toBe(false);
    expect(wrapper.find('iframe').exists()).toBe(false);
    expect((load.element as HTMLInputElement).value).toBe('20');
    expect((await savedData()).sessions[0]!.exercises[0]!.logs).toHaveLength(0);
    expect(wrapper.find('form.set-form').exists()).toBe(true);
  });

  it('saves numeric whey label inputs and retains them after remount', async () => {
    let wrapper = await app();
    await button(wrapper, 'Settings').trigger('click');
    await wrapper.get('#whey-kcal').setValue('120');
    await wrapper.get('#whey-protein').setValue('24');
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Settings saved.'));
    expect((await savedData()).settings.whey).toMatchObject({ calories: 120, protein: 24 });

    wrapper.unmount();
    wrappers.splice(wrappers.indexOf(wrapper), 1);
    await flushPromises();
    wrapper = mount(TrainingApp);
    wrappers.push(wrapper);
    await vi.waitFor(() => expect(wrapper.text()).toContain('Saved on this device'));
    await button(wrapper, 'Settings').trigger('click');
    expect((wrapper.get('#whey-kcal').element as HTMLInputElement).value).toBe('120');
    expect((wrapper.get('#whey-protein').element as HTMLInputElement).value).toBe('24');
  });

  it('moves to the new day when the app is reopened after midnight', async () => {
    vi.setSystemTime(new Date(2026, 10, 2, 23, 50));
    const wrapper = await app();
    const date = () => (wrapper.get('input[type="date"]').element as HTMLInputElement).value;
    expect(date()).toBe('2026-11-02');
    vi.setSystemTime(new Date(2026, 10, 3, 7, 0));
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(date()).toBe('2026-11-03'));
    expect(wrapper.get('[aria-label^="Monday 2 November"]').classes()).not.toContain(
      'border-input',
    );
  });

  it('finishes a forgotten workout when the app comes back, without a reload', async () => {
    vi.setSystemTime(new Date(2026, 10, 2, 18, 0));
    const wrapper = await app();
    await begin(wrapper);
    await wrapper.get('.set-fields [name="load"]').setValue('20');
    await wrapper.get('.set-fields [name="reps"]').setValue('7');
    await wrapper.get('.set-fields [name="effort"]').setValue('3');
    await wrapper.get('form.set-form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Set saved on this device.'));

    // A short break keeps the workout open.
    vi.setSystemTime(new Date(2026, 10, 2, 19, 0));
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(wrapper.find('form.set-form').exists()).toBe(true);

    vi.setSystemTime(new Date(2026, 10, 3, 7, 0));
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(wrapper.text()).toContain('Finished Upper A you left open.'));
    expect(wrapper.find('form.set-form').exists()).toBe(false);
    const [session] = (await savedData()).sessions;
    expect(session!.status).toBe('completed');
    expect(session!.completedAt).toBe(session!.exercises[0]!.logs[0]!.loggedAt);
  });

  it('restores a backup only after the replacement is confirmed', async () => {
    const wrapper = await app();
    await button(wrapper, 'Settings').trigger('click');
    const intake = {
      id: crypto.randomUUID(),
      date: '2026-11-01',
      kind: 'creatine' as const,
      product: 'Optimum Nutrition creatine',
      amount: 3.4,
      calories: null,
      protein: null,
      recordedAt: new Date().toISOString(),
    };
    const file = new File([encodeBackup({ ...emptyState(), intakes: [intake] })], 'backup.json', {
      type: 'application/json',
    });
    const input = wrapper.get('input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [file] });
    await input.trigger('change');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Review backup'));
    const replace = button(wrapper, 'Replace with this backup');
    expect(replace.attributes('disabled')).toBeDefined();
    await replace.trigger('click');
    expect(await savedData()).toBeUndefined();

    await wrapper.get('[role="checkbox"]').trigger('click');
    expect(replace.attributes('disabled')).toBeUndefined();
    await replace.trigger('click');
    await vi.waitFor(async () => expect((await savedData()).intakes).toEqual([intake]));
    await vi.waitFor(() => expect(wrapper.text()).toContain('Backup restored on this device.'));
  });

  it('keeps earlier push-up days scored against their own target when it is raised', async () => {
    vi.setSystemTime(new Date(2026, 10, 3, 9));
    const entry = (date: string) => ({
      id: crypto.randomUUID(),
      date,
      reps: 50,
      recordedAt: `${date}T08:00:00.000Z`,
    });
    const database = await openDB(databaseName, 1, {
      upgrade: (entry) => entry.createObjectStore('records'),
    });
    const pushups = {
      startDate: '2026-11-01',
      dailyTarget: 50,
      earlierTargets: [],
      entries: [entry('2026-11-01'), entry('2026-11-02')],
    };
    await database.put('records', { ...emptyState(), pushups }, 'state');
    database.close();
    const wrapper = await app();
    await button(wrapper, 'Push-ups').trigger('click');
    await wrapper.get('#pushup-daily').setValue('60');
    await wrapper.get<HTMLInputElement>('#pushup-daily').element.form!.requestSubmit();
    await vi.waitFor(() => expect(wrapper.text()).toContain('Daily target set to 60.'));
    expect(wrapper.find('[aria-label="Mon 2 Nov: 50 of 50 push-ups"]').exists()).toBe(true);
    expect(wrapper.find('[aria-label="Tue 3 Nov: 0 of 60 push-ups"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('60 to go');
    expect((await savedData()).pushups.earlierTargets).toEqual([
      { until: '2026-11-03', dailyTarget: 50 },
    ]);
    const tiles = wrapper.findAll('dl > div').map((tile) => tile.text().replace(/\s+/g, ''));
    expect(tiles).toContain('streak2'); // label comes first in the page, shown below the number
  });

  it('tracks daily push-ups: start, log, undo, start over', async () => {
    const wrapper = await app();
    await button(wrapper, 'Push-ups').trigger('click');
    await wrapper.get('#pushup-target').setValue('50');
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() =>
      expect(wrapper.findAll('[aria-label="Push-up days"] button')).toHaveLength(42),
    );
    expect(wrapper.text()).toContain('Day 1');

    await button(wrapper, '+25').trigger('click');
    await vi.waitFor(() => expect(wrapper.text()).toContain('25 to go'));
    await button(wrapper, '+25').trigger('click');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Target hit'));
    expect((await savedData()).pushups.entries.map((entry) => entry.reps)).toEqual([25, 25]);

    await wrapper.get('[aria-label="Undo last entry"]').trigger('click');
    await vi.waitFor(async () => expect((await savedData()).pushups.entries).toHaveLength(1));
    expect(wrapper.text()).toContain('25 to go');

    await button(wrapper, 'Start over from today').trigger('click');
    await button(wrapper, 'Delete and restart').trigger('click');
    await vi.waitFor(async () => expect((await savedData()).pushups.entries).toHaveLength(0));
    expect((await savedData()).pushups.startDate).not.toBeNull();
    expect(wrapper.text()).toContain('50 to go');
  });

  it('logs a missed push-up day after midnight and undoes only that day', async () => {
    vi.setSystemTime(new Date(2026, 10, 2, 23, 55));
    const wrapper = await app();
    await button(wrapper, 'Push-ups').trigger('click');
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.find('time[datetime]').exists()).toBe(true));
    await button(wrapper, '+10').trigger('click');
    await vi.waitFor(async () => expect((await savedData()).pushups.entries).toHaveLength(1));

    vi.setSystemTime(new Date(2026, 10, 3, 0, 5));
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(wrapper.text()).toContain('Day 2'));
    expect(wrapper.get('h2').text()).not.toBe('Today');
    const date = () => wrapper.get('time').attributes('datetime');
    expect(date()).toBe('2026-11-03');
    await wrapper.get('[aria-label^="Mon 2 Nov:"]').trigger('click');
    expect(date()).toBe('2026-11-02');
    expect(wrapper.text()).toContain('Monday, 2 November 2026');
    await button(wrapper, '+25').trigger('click');
    await vi.waitFor(() => expect(wrapper.text()).toContain('65 to go'));
    expect(wrapper.text()).toContain('saved for 2 Nov 2026');
    await wrapper.get('[aria-label="Custom number of push-ups"]').setValue('7');
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.text()).toContain('58 to go'));
    await wrapper.get('[aria-label^="Tue 3 Nov:"]').trigger('click');
    await button(wrapper, '+5').trigger('click');
    await vi.waitFor(() => expect(wrapper.text()).toContain('95 to go'));
    await wrapper.get('[aria-label^="Mon 2 Nov:"]').trigger('click');
    await wrapper.get('[aria-label="Undo last entry"]').trigger('click');
    await vi.waitFor(() => expect(wrapper.text()).toContain('65 to go'));
    expect((await savedData()).pushups.entries.map(({ date, reps }) => ({ date, reps }))).toEqual([
      { date: '2026-11-02', reps: 10 },
      { date: '2026-11-02', reps: 25 },
      { date: '2026-11-03', reps: 5 },
    ]);
    await wrapper.get('[aria-label^="Tue 3 Nov:"]').trigger('click');
    expect(date()).toBe('2026-11-03');
    expect(wrapper.get('[aria-label^="Wed 4 Nov:"]').attributes('disabled')).toBeDefined();
    await wrapper.get('[aria-label^="Mon 2 Nov:"]').trigger('click');
    expect(date()).toBe('2026-11-02');
    expect(wrapper.get('[aria-label^="Sun 1 Nov:"]').attributes('disabled')).toBeDefined();
  });

  it('refreshes the push-up day across midnight without leaving the app', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date(2026, 10, 2, 23, 59, 50));
    const wrapper = await app();
    await button(wrapper, 'Push-ups').trigger('click');
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.find('time[datetime]').exists()).toBe(true));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(wrapper.get('time').attributes('datetime')).toBe('2026-11-03');
    expect(wrapper.text()).toContain('Day 2');
    await wrapper.get('[aria-label^="Mon 2 Nov:"]').trigger('click');
    await button(wrapper, '+20').trigger('click');
    await vi.waitFor(() => expect(wrapper.text()).toContain('80 to go'));
    expect((await savedData()).pushups.entries[0]!.date).toBe('2026-11-02');
  });

  it('retains a custom push-up amount after a failed save and clears it after retrying', async () => {
    const wrapper = await app();
    await button(wrapper, 'Push-ups').trigger('click');
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.find('time[datetime]').exists()).toBe(true));
    const input = wrapper.get<HTMLInputElement>('[aria-label="Custom number of push-ups"]');
    await input.setValue('37');
    const save = vi
      .spyOn(WorkoutDatabase.prototype, 'save')
      .mockRejectedValueOnce(new Error('Storage is full.'));
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Storage is full.'));
    expect(wrapper.get('.app-header [role="status"]').text()).toBe('Not saved · check below');
    expect(input.element.value).toBe('37');
    expect((await savedData()).pushups.entries).toHaveLength(0);
    save.mockRestore();
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() => expect(input.element.value).toBe(''));
    expect((await savedData()).pushups.entries[0]!.reps).toBe(37);
    expect(wrapper.get('.app-header [role="status"]').text()).toContain('Saved on this device');
  });

  it('uses the rest minutes chosen in Settings for the timer', async () => {
    const wrapper = await app();
    await button(wrapper, 'Settings').trigger('click');
    await wrapper.get('input#rest').setValue('20');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.text()).toContain('Rest must be between 0.5 and 10 minutes');
    await wrapper.get('input#rest').setValue('2');
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(async () => expect((await savedData()).settings.restMinutes).toBe(2));
    await button(wrapper, 'Plan').trigger('click');
    await begin(wrapper);
    expect(wrapper.text()).toContain('2 min');
    const inputs = wrapper.findAll('.set-fields input');
    await inputs[0]!.setValue('20');
    await inputs[1]!.setValue('7');
    await inputs[2]!.setValue('3');
    const before = Date.now();
    await wrapper.get('form.set-form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Set saved on this device.'));
    const restMs = (await savedData()).timer!.endsAt - before;
    expect(restMs).toBeGreaterThanOrEqual(120_000);
    expect(restMs).toBeLessThan(125_000);
    // Starts at the full rest, not a second over.
    expect(wrapper.get('[role=timer]').text()).toContain('2:00');
  });

  it('starts the next set with the values of the last one', async () => {
    const wrapper = await app();
    await begin(wrapper);
    const inputs = wrapper.findAll('.set-fields input');
    await inputs[0]!.setValue('20');
    await inputs[1]!.setValue('7');
    await inputs[2]!.setValue('3');
    await wrapper.get('form.set-form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Record set 2'));
    const next = wrapper.findAll<HTMLInputElement>('.set-fields input');
    expect(next.map((input) => input.element.value)).toEqual(['20', '7', '3']);
  });

  it('skips the load for bodyweight moves and logs each side of one-sided moves', async () => {
    const wrapper = await app();
    await wrapper.get('input[type="date"]').setValue('2026-11-03');
    await button(wrapper, 'Start workout').trigger('click');
    await vi.waitFor(() => expect(wrapper.find('form.set-form').exists()).toBe(true));
    const chip = (name: string) =>
      wrapper.get(`nav[aria-label="Exercises"] button[aria-label*="${name}"]`);
    await chip('Hanging knee raise').trigger('click');
    expect(wrapper.find('[id^="load-"]').exists()).toBe(false);
    await chip('Supported single-leg standing DB calf raise').trigger('click');
    expect(wrapper.text()).toContain('both sides');
    await wrapper.get('#load-1').setValue('16');
    await wrapper.get('#left-1').setValue('10');
    await wrapper.get('#right-1').setValue('9');
    await wrapper.get('#effort-1').setValue('2');
    await wrapper.get('form.set-form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.text()).toContain('L 10 / R 9'));
    const rdl = (await savedData()).sessions[0]!.exercises.find(
      (item) => item.exercise.id === 'supported-single-leg-standing-db-calf-raise',
    )!;
    expect(rdl.logs[0]).toMatchObject({ load: 16, reps: 9, sides: { left: 10, right: 9 } });
  });

  it('remembers a switched workout and drops the untouched draft it replaces', async () => {
    const first = await app();
    await first.get('input[type="date"]').setValue('2026-11-02');
    await first.get('select').setValue('lowerB');
    await button(first, 'Start workout').trigger('click');
    await vi.waitFor(() => expect(first.find('form.set-form').exists()).toBe(true));
    // Reopen the app: the switch must come back from storage, not memory.
    const wrapper = mount(TrainingApp);
    wrappers.push(wrapper);
    await vi.waitFor(() => expect(wrapper.text()).toContain('Saved on this device'));
    await wrapper.get('input[type="date"]').setValue('2026-11-02');
    expect(wrapper.get('.workout-title').text()).toBe('Lower B');
    await wrapper.get('select').setValue('upperA');
    await button(wrapper, 'Start workout').trigger('click');
    await vi.waitFor(() => expect(wrapper.find('form.set-form').exists()).toBe(true));
    expect((await savedData()).sessions.map((session) => session.workoutId)).toEqual(['upperA']);
  });

  it('hides the save confirmation by itself', async () => {
    const wrapper = await app();
    await button(wrapper, 'Settings').trigger('click');
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Settings saved.'));
    await vi.waitFor(() => expect(wrapper.text()).not.toContain('Settings saved.'), {
      timeout: 4000,
    });
  });

  it('records a set, reopens it after remount, corrects it, and completes a partial session', async () => {
    let wrapper = await app();
    await begin(wrapper);
    const inputs = wrapper.findAll('.set-fields input');
    await inputs[0]!.setValue('20');
    await inputs[1]!.setValue('7');
    await inputs[2]!.setValue('3');
    await wrapper.get('form.set-form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Set saved on this device.'));
    const deadline = (await savedData()).timer!.endsAt;
    expect((await savedData()).sessions[0]!.exercises[0]!.logs).toHaveLength(1);

    wrapper.unmount();
    wrappers.splice(wrappers.indexOf(wrapper), 1);
    await flushPromises();
    wrapper = mount(TrainingApp);
    wrappers.push(wrapper);
    await vi.waitFor(() => expect(wrapper.text()).toContain('Saved on this device'));
    await wrapper.get('input[type="date"]').setValue('2026-11-02');
    await button(wrapper, 'Resume workout').trigger('click');
    await vi.waitFor(() => expect(wrapper.text()).toContain('20 kg × 7'));
    expect((await savedData()).timer!.endsAt).toBe(deadline);

    await button(wrapper, 'Edit').trigger('click');
    await wrapper.findAll('.set-fields input')[1]!.setValue('8');
    await wrapper.get('form.set-form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Corrected set saved'));
    expect((await savedData()).sessions[0]!.exercises[0]!.logs).toHaveLength(1);
    expect((await savedData()).timer!.endsAt).toBe(deadline);
    await button(wrapper, 'Finish workout').trigger('click');
    // The confirmation is a modal teleported to <body>, outside the wrapper.
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).not.toBeNull());
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain('saved as a partial workout');
    expect(dialog.textContent).toContain('Keep training');
    [...dialog.querySelectorAll('button')]
      .find((entry) => entry.textContent?.trim() === 'Finish anyway')!
      .click();
    await vi.waitFor(() => expect(wrapper.text()).toContain('Completed · partial'));
    expect(document.querySelector('[data-confetti]')).not.toBeNull();
    expect(wrapper.text()).toContain('Upper A finished. Nice work.');
    expect((await savedData()).sessions[0]!.status).toBe('completed');
    expect((await savedData()).timer).toBeNull();

    await button(wrapper, 'Plan').trigger('click');
    await wrapper.get('input[type="date"]').setValue('2026-11-02');
    await vi.waitFor(() => expect(wrapper.text()).toContain('View in history'));
    expect(wrapper.text()).toContain('Completed · partial');
    expect(wrapper.find('[aria-label$=", completed"]').exists()).toBe(true);
  });

  it('logs supplements on a rest day without inventing missing nutrition', async () => {
    const wrapper = await app();
    await button(wrapper, 'Supplements').trigger('click');
    await wrapper.get('input[type="date"]').setValue('2026-11-01');
    const forms = wrapper.findAll('form');
    await forms[0]!.trigger('submit');
    await vi.waitFor(() => expect(wrapper.text()).toMatch(/partial totals/i));
    await forms[1]!.trigger('submit');
    await vi.waitFor(async () => expect((await savedData()).intakes).toHaveLength(2));
    const entries = (await savedData()).intakes;
    expect(entries[0]!.date).toBe('2026-11-01');
    expect(entries[0]!.calories).toBeNull();
    expect(entries[1]!.amount).toBe(3.4);
    await vi.waitFor(() => expect(wrapper.text()).toContain('3.4 g'));
    expect(wrapper.text()).toContain('Log more');
  });

  it('applies a phase change to the plan and to a started workout with nothing logged', async () => {
    const wrapper = await app();
    await begin(wrapper);
    expect(wrapper.text()).toContain('0/10 exercises done');
    await button(wrapper, 'Back to plan').trigger('click');
    await button(wrapper, 'Settings').trigger('click');
    await wrapper.get('#phase').setValue('baseline');
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Settings saved.'));
    await button(wrapper, 'Plan').trigger('click');
    expect(wrapper.text()).toContain('23 working sets');
    await button(wrapper, 'Start workout').trigger('click');
    await vi.waitFor(() => expect(wrapper.text()).toContain('0/10 exercises done'));
    expect((await savedData()).sessions.map((session) => session.phase)).toEqual(['baseline']);
  });

  it('cancels an open workout, asking first once sets are logged', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const wrapper = await app();
    await begin(wrapper);
    await button(wrapper, 'Back to plan').trigger('click');
    await button(wrapper, 'Cancel workout').trigger('click');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Start workout'));
    expect(confirm).not.toHaveBeenCalled();
    expect((await savedData()).sessions).toEqual([]);

    await begin(wrapper);
    const inputs = wrapper.findAll('.set-fields input');
    for (const [index, value] of ['20', '7', '3'].entries()) await inputs[index]!.setValue(value);
    await wrapper.get('form.set-form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Set saved on this device.'));
    await button(wrapper, 'Back to plan').trigger('click');
    await button(wrapper, 'Cancel workout').trigger('click');
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('The set you logged'));
    expect((await savedData()).sessions).toHaveLength(1);
    confirm.mockReturnValue(true);
    await button(wrapper, 'Cancel workout').trigger('click');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Start workout'));
    expect(await savedData()).toMatchObject({ sessions: [], timer: null });
    confirm.mockRestore();
  });

  it('keeps the targets of a workout that already has logged sets', async () => {
    const wrapper = await app();
    await begin(wrapper);
    const inputs = wrapper.findAll('.set-fields input');
    for (const [index, value] of ['20', '7', '3'].entries()) await inputs[index]!.setValue(value);
    await wrapper.get('form.set-form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Set saved on this device.'));
    // One set of a two-set exercise: the exercise is one unit, so its bar is not filled.
    expect(wrapper.get('.step-bar button').classes()).not.toContain('is-done');
    await button(wrapper, 'Back to plan').trigger('click');
    await button(wrapper, 'Settings').trigger('click');
    await wrapper.get('#phase').setValue('baseline');
    await wrapper.get('form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Settings saved.'));
    await button(wrapper, 'Plan').trigger('click');
    expect(wrapper.text()).toContain('0 / 10 exercises done');
    expect(wrapper.get('.segments i').attributes('style')).toContain('scaleX(0)');
    expect((await savedData()).sessions.map((session) => session.phase)).toEqual(['intro']);
  });

  it('swaps from the plan: starts the workout with the alternative in place', async () => {
    const wrapper = await app();
    await wrapper.get('input[type="date"]').setValue('2026-11-02');
    await wrapper
      .findAll('button')
      .find((item) => item.text().includes('Swap for this workout'))!
      .trigger('click');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Exercise swapped for this workout.'));
    expect(wrapper.get('main h1').text()).toBe('Smith flat bench press');
    expect((await savedData()).sessions[0]!.exercises[0]!.exercise.name).toBe(
      'Smith flat bench press',
    );
  });

  it('swaps an exercise for its alternative and logs it', async () => {
    const wrapper = await app();
    await begin(wrapper);
    await wrapper
      .findAll('button')
      .find((item) => item.text().includes('Swap to'))!
      .trigger('click');
    await vi.waitFor(() => expect(wrapper.get('main h1').text()).toBe('Smith flat bench press'));
    const inputs = wrapper.findAll('.set-fields input');
    for (const [index, value] of ['20', '7', '3'].entries()) await inputs[index]!.setValue(value);
    await wrapper.get('form.set-form').trigger('submit');
    await vi.waitFor(async () =>
      expect((await savedData()).sessions[0]!.exercises[0]!.logs).toHaveLength(1),
    );
    expect((await savedData()).sessions[0]!.exercises[0]!.exercise.loadKind).toBe('smith');
  });

  it('resumes at the first exercise with sets left', async () => {
    const wrapper = await app();
    await begin(wrapper);
    for (const index of [1, 2]) {
      const inputs = wrapper.findAll('.set-fields input');
      for (const [field, value] of ['20', '7', '3'].entries()) await inputs[field]!.setValue(value);
      await wrapper.get('form.set-form').trigger('submit');
      await vi.waitFor(async () =>
        expect((await savedData()).sessions[0]!.exercises[0]!.logs).toHaveLength(index),
      );
    }
    await button(wrapper, 'Back to plan').trigger('click');
    await button(wrapper, 'Resume workout').trigger('click');
    expect(wrapper.get('main h1').text()).toBe('UNICA lat pulldown');
  });

  it('suggests full baseline after two weeks and six finished introduction workouts', async () => {
    const days = [
      '2026-11-02',
      '2026-11-03',
      '2026-11-05',
      '2026-11-06',
      '2026-11-09',
      '2026-11-10',
    ];
    const ids = ['upperA', 'lowerA', 'upperB', 'lowerB'] as const;
    const done = days.map((day, index) => {
      const session = startSession(ids[index % 4]!, day, 'intro');
      return finishSession(
        recordSet(session, session.exercises[0]!.exercise.id, {
          index: 1,
          load: 20,
          reps: 6,
          effort: 3,
          loggedAt: `${day}T18:00:00.000Z`,
        }),
      );
    });
    async function open(sessions: typeof done) {
      await deleteDB(databaseName);
      const database = await openDB(databaseName, 1, {
        upgrade: (entry) => entry.createObjectStore('records'),
      });
      await database.put('records', { ...emptyState(), sessions }, 'state');
      database.close();
      return app();
    }
    vi.setSystemTime(new Date(2026, 10, 16, 9));
    // Two weeks on the calendar, but only five workouts.
    const short = await open(done.slice(0, 5));
    expect(short.text()).not.toContain('Two weeks of introduction done');
    short.unmount();
    wrappers.splice(0);
    vi.setSystemTime(new Date(2026, 10, 12, 9));
    const wrapper = await open(done);
    expect(wrapper.text()).not.toContain('Two weeks of introduction done');
    vi.setSystemTime(new Date(2026, 10, 16, 9));
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(wrapper.text()).toContain('Two weeks of introduction done'));
    await button(wrapper, 'Switch to Full baseline').trigger('click');
    expect(wrapper.text()).toContain('Settings & data');
  });

  it('skips a training day quietly, marks it in the week and undoes it', async () => {
    vi.setSystemTime(new Date(2026, 10, 16, 9)); // Monday, Upper A
    const wrapper = await app();
    await button(wrapper, 'Skip today').trigger('click');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Skipped today'));
    expect(wrapper.findAll('button').some((entry) => entry.text().includes('Start workout'))).toBe(
      false,
    );
    expect(wrapper.find('[aria-label*="16 November"]').attributes('aria-label')).toContain(
      'skipped',
    );
    expect((await savedData()).skipped).toEqual(['2026-11-16']);
    await button(wrapper, 'Undo').trigger('click');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Start workout'));
    expect((await savedData()).skipped).toEqual([]);
  });

  it('nudges for a backup after a finished workout and clears once downloaded', async () => {
    vi.setSystemTime(new Date(2026, 10, 16, 19)); // Monday, same day as the finished workout
    const upperA = startSession('upperA', '2026-11-16', 'intro');
    const done = finishSession(
      recordSet(upperA, upperA.exercises[0]!.exercise.id, {
        index: 1,
        load: 20,
        reps: 6,
        effort: 3,
        loggedAt: '2026-11-16T18:00:00.000Z',
      }),
    );
    const database = await openDB(databaseName, 1, {
      upgrade: (entry) => entry.createObjectStore('records'),
    });
    await database.put('records', { ...emptyState(), sessions: [done] }, 'state');
    database.close();
    URL.createObjectURL = () => 'blob:backup';
    URL.revokeObjectURL = () => undefined;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const wrapper = await app();
    expect(wrapper.text()).toContain('No backup yet.');
    await button(wrapper, 'Back up now').trigger('click');
    await button(wrapper, 'Download JSON backup').trigger('click');
    await vi.waitFor(async () => expect((await savedData()).lastBackupAt).not.toBeNull());
    await wrapper.get('nav button').trigger('click');
    expect(wrapper.text()).not.toContain('No backup yet.');
  });

  it('suggests a lighter week after six weeks and starts it with half the sets', async () => {
    const upperA = startSession('upperA', '2026-11-02', 'intro');
    const done = finishSession(
      recordSet(upperA, upperA.exercises[0]!.exercise.id, {
        index: 1,
        load: 20,
        reps: 6,
        effort: 3,
        loggedAt: '2026-11-02T18:00:00.000Z',
      }),
    );
    const database = await openDB(databaseName, 1, {
      upgrade: (entry) => entry.createObjectStore('records'),
    });
    await database.put(
      'records',
      { ...emptyState(), sessions: [done], lastBackupAt: '2026-12-14T08:00:00.000Z' },
      'state',
    );
    database.close();
    vi.setSystemTime(new Date(2026, 11, 14, 9)); // Monday, Upper A, six weeks later
    const wrapper = await app();
    expect(wrapper.text()).toContain('Six weeks of steady training.');
    await button(wrapper, 'Start lighter week').trigger('click');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Lighter week until Sun 20 Dec.'));
    expect(wrapper.text()).toContain('1 × 5–8');
    expect(wrapper.text()).toContain('Introduction · 1 set, 3 RIR');
    expect((await savedData()).lighterWeeks).toEqual(['2026-12-14']);
    await begin(wrapper, '2026-12-14');
    const session = (await savedData()).sessions.find((item) => item.status === 'active')!;
    expect(session.light).toBe(true);
    expect(session.exercises.every((entry) => entry.exercise.sets === 1)).toBe(true);
  });

  it('offers a workout missed earlier this week and switches to it in one tap', async () => {
    const upperA = startSession('upperA', '2026-11-16', 'intro');
    const done = finishSession(
      recordSet(upperA, upperA.exercises[0]!.exercise.id, {
        index: 1,
        load: 20,
        reps: 6,
        effort: 3,
        loggedAt: '2026-11-16T18:00:00.000Z',
      }),
    );
    const database = await openDB(databaseName, 1, {
      upgrade: (entry) => entry.createObjectStore('records'),
    });
    await database.put('records', { ...emptyState(), sessions: [done] }, 'state');
    database.close();
    vi.setSystemTime(new Date(2026, 10, 18, 9)); // Wednesday, rest day; Tuesday's Lower A skipped
    const wrapper = await app();
    expect(wrapper.text()).toContain('You missed Lower A this week.');
    expect(wrapper.text()).toContain('This week: 1 of 4 workouts');
    expect(wrapper.text()).not.toContain('improved');
    await button(wrapper, 'Do it today').trigger('click');
    expect(wrapper.text()).not.toContain('You missed');
    expect(wrapper.get('h2.workout-title').text()).toBe('Lower A');
  });

  it("keeps today's workout by moving it when a missed one is done instead", async () => {
    const lowerB = startSession('lowerB', '2026-11-13', 'intro');
    const done = finishSession(
      recordSet(lowerB, lowerB.exercises[0]!.exercise.id, {
        index: 1,
        load: 20,
        reps: 6,
        effort: 3,
        loggedAt: '2026-11-13T18:00:00.000Z',
      }),
    );
    const database = await openDB(databaseName, 1, {
      upgrade: (entry) => entry.createObjectStore('records'),
    });
    await database.put('records', { ...emptyState(), sessions: [done] }, 'state');
    database.close();
    vi.setSystemTime(new Date(2026, 10, 17, 9)); // Tuesday, Lower A; Monday's Upper A missed
    const wrapper = await app();
    await button(wrapper, 'Do it today').trigger('click');
    expect(wrapper.get('h2.workout-title').text()).toBe('Upper A');
    expect(wrapper.text()).toContain('Lower A moves to Wednesday.');
    await button(wrapper, 'Start workout').trigger('click');
    await vi.waitFor(async () => expect((await savedData()).sessions).toHaveLength(2));
    vi.setSystemTime(new Date(2026, 10, 18, 9));
    document.dispatchEvent(new Event('visibilitychange'));
    await button(wrapper, 'Back to plan').trigger('click');
    expect(wrapper.get('h2.workout-title').text()).toBe('Lower A');
    expect(wrapper.find('[aria-label*="18 November"]').attributes('aria-label')).toContain(
      'Lower A',
    );
  });

  it('frees the day of a workout done early and says why', async () => {
    vi.setSystemTime(new Date(2026, 10, 17, 9)); // Tuesday
    const wrapper = await app();
    await wrapper.get('select').setValue('upperB');
    await button(wrapper, 'Start workout').trigger('click');
    await vi.waitFor(async () => expect((await savedData()).sessions).toHaveLength(1));
    await button(wrapper, 'Back to plan').trigger('click');
    await wrapper.get('input[type="date"]').setValue('2026-11-19');
    expect(wrapper.get('h2.workout-title').text()).toBe('Rest day');
    expect(wrapper.text()).toContain('Upper B is on Tuesday this week, so this day is free.');
  });

  it('does not start a rest timer after the last set of the workout', async () => {
    const session = startSession('upperA', '2026-11-16', 'intro');
    const [last, ...rest] = [...session.exercises].reverse();
    let almost = session;
    for (const entry of rest)
      for (let index = 1; index <= entry.exercise.sets; index++)
        almost = recordSet(almost, entry.exercise.id, {
          index,
          load: entry.exercise.loadKind === 'bodyweight' ? null : 20,
          reps: entry.exercise.min,
          effort: 3,
          loggedAt: new Date(2026, 10, 16, 18).toISOString(),
        });
    almost = recordSet(almost, last!.exercise.id, {
      index: 1,
      load: last!.exercise.loadKind === 'bodyweight' ? null : 20,
      reps: last!.exercise.min,
      effort: 3,
      loggedAt: new Date(2026, 10, 16, 18).toISOString(),
    });
    const database = await openDB(databaseName, 1, {
      upgrade: (entry) => entry.createObjectStore('records'),
    });
    await database.put('records', { ...emptyState(), sessions: [almost] }, 'state');
    database.close();
    vi.setSystemTime(new Date(2026, 10, 16, 18, 30));
    const wrapper = await app();
    await wrapper.get('input[type="date"]').setValue('2026-11-16');
    await button(wrapper, 'Resume workout').trigger('click');
    await vi.waitFor(() => expect(wrapper.find('form.set-form').exists()).toBe(true));
    await wrapper.get('form.set-form').trigger('submit');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Set saved on this device.'));
    expect((await savedData()).timer).toBeNull();
  });

  it('shows a storage error instead of resetting an unsupported saved schema', async () => {
    const database = await openDB(databaseName, 1, {
      upgrade: (entry) => entry.createObjectStore('records'),
    });
    await database.put('records', { schemaVersion: 999, retained: true }, 'state');
    database.close();
    const wrapper = mount(TrainingApp);
    wrappers.push(wrapper);
    await vi.waitFor(() =>
      expect(wrapper.text()).toContain('Download a copy so it can be repaired'),
    );
    expect(wrapper.findAll('button').some((entry) => entry.text() === 'Start workout')).toBe(false);

    const files: Blob[] = [];
    URL.createObjectURL = (file) => `blob:${files.push(file as Blob)}`;
    URL.revokeObjectURL = () => undefined;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await button(wrapper, 'Download my data').trigger('click');
    await vi.waitFor(() => expect(wrapper.text()).toContain('Download requested'));
    expect(JSON.parse(await files[0]!.text())).toMatchObject({
      format: 'steady-backup',
      data: { schemaVersion: 999, retained: true },
    });

    const reopened = await openDB(databaseName);
    expect(await reopened.get('records', 'state')).toEqual({ schemaVersion: 999, retained: true });
    reopened.close();
  });
});
