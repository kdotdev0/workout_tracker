import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import RestTimer from './RestTimer.vue';

describe('RestTimer', () => {
  it('keeps the live region quiet during countdown and announces Ready when rest ends', async () => {
    const wrapper = mount(RestTimer, {
      props: { display: '1:30', done: false, busy: false, fraction: 0.5 },
    });

    const status = wrapper.get('[role="status"]');
    expect(status.attributes('aria-live')).toBe('polite');
    expect(status.text()).toBe('');

    await wrapper.setProps({ display: '0:00', done: true, fraction: 0 });
    expect(status.text()).toBe('Ready. Rest complete.');

    await wrapper.setProps({ display: '2:00', done: false, fraction: 1 });
    expect(status.text()).toBe('');
  });
});
