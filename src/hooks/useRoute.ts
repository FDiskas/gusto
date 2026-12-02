import { useMemo, useSyncExternalStore } from 'react';
import { parseRoute, type Route, routeToPath } from '@/lib/route';

const ROUTE_CHANGE_EVENT = 'gusto:routechange';
const IN_APP_NAVIGATION_STATE = { inApp: true };

function subscribe(onChange: () => void): () => void {
  window.addEventListener('popstate', onChange);
  window.addEventListener(ROUTE_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener('popstate', onChange);
    window.removeEventListener(ROUTE_CHANGE_EVENT, onChange);
  };
}

const getPathname = () => window.location.pathname;
const getServerPathname = () => '/';

/** Current route, kept in sync with the address bar and the browser back/forward buttons */
export function useRoute(): Route {
  const pathname = useSyncExternalStore(subscribe, getPathname, getServerPathname);
  return useMemo(() => parseRoute(pathname), [pathname]);
}

/** Pushes a new history entry, or swaps the current one when `replace` is set */
export function navigate(route: Route, { replace = false }: { replace?: boolean } = {}): void {
  const path = routeToPath(route);
  if (path === window.location.pathname) return;

  if (replace) {
    window.history.replaceState(window.history.state, '', path);
  } else {
    window.history.pushState(IN_APP_NAVIGATION_STATE, '', path);
  }
  window.dispatchEvent(new Event(ROUTE_CHANGE_EVENT));
}

/** Steps back inside the app, or replaces the entry when the page was opened straight from a link */
export function goBackOr(fallback: Route): void {
  if (window.history.state?.inApp) {
    window.history.back();
  } else {
    navigate(fallback, { replace: true });
  }
}
