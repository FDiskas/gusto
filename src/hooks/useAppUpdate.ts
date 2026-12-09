import { useCallback, useEffect, useRef, useState } from 'react';

const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;

/**
 * Registers the service worker and tells when a newer build waits to be activated.
 * Only the user's tap on "Update" activates it, so a form being filled in is never lost to a surprise reload.
 */
export function useAppUpdate() {
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const applying = useRef(false);

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    const container = navigator.serviceWorker;
    let registration: ServiceWorkerRegistration | undefined;
    let cancelled = false;

    // A worker that installs while the page has no controller is the very first install, not an update
    const offer = (worker: ServiceWorker | null) => {
      if (worker && container.controller) setWaitingWorker(worker);
    };
    const watch = (worker: ServiceWorker) =>
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed') offer(worker);
      });
    const checkForUpdate = () => void registration?.update().catch(() => undefined);
    const checkWhenVisible = () => {
      if (document.visibilityState === 'visible') checkForUpdate();
    };
    const reloadAfterSwap = () => {
      if (applying.current) window.location.reload();
    };

    void container.register('/sw.js').then((reg) => {
      if (cancelled) return;
      registration = reg;
      offer(reg.waiting);
      if (reg.installing) watch(reg.installing);
      reg.addEventListener('updatefound', () => reg.installing && watch(reg.installing));
      checkForUpdate();
    });

    container.addEventListener('controllerchange', reloadAfterSwap);
    document.addEventListener('visibilitychange', checkWhenVisible);
    const timer = setInterval(checkForUpdate, UPDATE_CHECK_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
      container.removeEventListener('controllerchange', reloadAfterSwap);
      document.removeEventListener('visibilitychange', checkWhenVisible);
    };
  }, []);

  /** Activates the waiting build; the page reloads itself once the new worker takes over */
  const applyUpdate = useCallback(() => {
    applying.current = true;
    waitingWorker?.postMessage({ type: 'SKIP_WAITING' });
  }, [waitingWorker]);

  return { updateReady: waitingWorker !== null, applyUpdate };
}
