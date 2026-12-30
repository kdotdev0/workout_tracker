import { onMounted, onUnmounted } from 'vue';
import { useEventListener } from '@vueuse/core';

/**
 * Keeps the screen awake while the owning view is mounted and visible.
 * Silently no-ops when the browser does not support Screen Wake Lock or declines it
 * (for example, low-battery mode).
 */
export function useScreenWakeLock() {
  let active = true;
  let sentinel: WakeLockSentinel | null = null;
  let pending = false;

  async function acquire() {
    if (!active || sentinel || pending || document.visibilityState !== 'visible') return;
    const wakeLock = navigator.wakeLock;
    if (!wakeLock?.request) return;
    pending = true;
    try {
      const lock = await wakeLock.request('screen');
      if (!active || document.visibilityState !== 'visible') {
        void lock.release().catch(() => undefined);
        return;
      }
      sentinel = lock;
      lock.addEventListener(
        'release',
        () => {
          if (sentinel === lock) sentinel = null;
        },
        { once: true },
      );
    } catch {
      // Battery saver, denied permission, or unsupported environment: stay quiet.
    } finally {
      pending = false;
    }
  }

  function release() {
    const current = sentinel;
    sentinel = null;
    if (current) void current.release().catch(() => undefined);
  }

  onMounted(() => {
    void acquire();
  });

  useEventListener(document, 'visibilitychange', () => {
    if (document.visibilityState === 'visible') void acquire();
    else release();
  });

  onUnmounted(() => {
    active = false;
    release();
  });
}
