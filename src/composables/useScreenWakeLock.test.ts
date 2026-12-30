import { defineComponent } from 'vue';
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useScreenWakeLock } from './useScreenWakeLock';

const Host = defineComponent({
  setup() {
    useScreenWakeLock();
    return () => null;
  },
});

function createSentinel() {
  const listeners: (() => void)[] = [];
  const sentinel = {
    released: false,
    type: 'screen' as const,
    release: vi.fn(async () => {
      sentinel.released = true;
      for (const listener of listeners.splice(0)) listener();
    }),
    addEventListener: vi.fn((event: string, listener: () => void) => {
      if (event === 'release') listeners.push(listener);
    }),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
    onrelease: null,
  };
  return sentinel;
}

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

afterEach(() => {
  vi.restoreAllMocks();
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  Object.defineProperty(navigator, 'wakeLock', { value: undefined, configurable: true });
});

describe('useScreenWakeLock', () => {
  it('requests a screen wake lock while mounted and releases it on unmount', async () => {
    const sentinel = createSentinel();
    const request = vi.fn().mockResolvedValue(sentinel);
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });

    const wrapper = mount(Host);
    await flushPromises();
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('screen');
    expect(sentinel.release).not.toHaveBeenCalled();

    wrapper.unmount();
    await flushPromises();
    expect(sentinel.release).toHaveBeenCalledTimes(1);
  });

  it('releases on hide and re-acquires when returning to the app', async () => {
    const first = createSentinel();
    const second = createSentinel();
    const request = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });

    const wrapper = mount(Host);
    await flushPromises();
    expect(request).toHaveBeenCalledTimes(1);

    setVisibility('hidden');
    await flushPromises();
    expect(first.release).toHaveBeenCalledTimes(1);

    setVisibility('visible');
    await flushPromises();
    expect(request).toHaveBeenCalledTimes(2);
    expect(second.release).not.toHaveBeenCalled();

    wrapper.unmount();
    await flushPromises();
    expect(second.release).toHaveBeenCalledTimes(1);
  });

  it('releases a wake lock that resolves after unmount', async () => {
    const sentinel = createSentinel();
    let resolveLock!: (value: typeof sentinel) => void;
    const request = vi.fn(
      () =>
        new Promise<typeof sentinel>((resolve) => {
          resolveLock = resolve;
        }),
    );
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });

    const wrapper = mount(Host);
    wrapper.unmount();
    resolveLock(sentinel);
    await flushPromises();
    expect(sentinel.release).toHaveBeenCalledTimes(1);
  });

  it('stays quiet when Wake Lock is unsupported or declined', async () => {
    const unsupported = mount(Host);
    await flushPromises();
    unsupported.unmount();

    const request = vi.fn().mockRejectedValue(new DOMException('Battery saver', 'NotAllowedError'));
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
    const declined = mount(Host);
    await flushPromises();
    expect(request).toHaveBeenCalledTimes(1);
    declined.unmount();
  });
});
