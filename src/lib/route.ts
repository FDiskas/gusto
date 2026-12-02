import type { AppTab } from '@/domain/types';

export type Route = { page: 'tab'; tab: AppTab } | { page: 'recipe'; recipeId: string };

export const DISCOVER_ROUTE: Route = { page: 'tab', tab: 'discover' };

const TAB_PATHS: Record<AppTab, string> = { discover: '/', fridge: '/fridge', saved: '/saved' };
const RECIPE_PATH_PREFIX = '/recipes/';

export function tabRoute(tab: AppTab): Route {
  return { page: 'tab', tab };
}

export function recipeRoute(recipeId: string): Route {
  return { page: 'recipe', recipeId };
}

export function routeToPath(route: Route): string {
  return route.page === 'tab' ? TAB_PATHS[route.tab] : `${RECIPE_PATH_PREFIX}${encodeURIComponent(route.recipeId)}`;
}

/** Unknown or malformed paths fall back to the discover tab, so a mistyped link still opens the app */
export function parseRoute(pathname: string): Route {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;

  if (path.startsWith(RECIPE_PATH_PREFIX)) {
    const recipeId = decodeRecipeId(path.slice(RECIPE_PATH_PREFIX.length));
    return recipeId ? recipeRoute(recipeId) : DISCOVER_ROUTE;
  }

  const tab = (Object.keys(TAB_PATHS) as AppTab[]).find((candidate) => TAB_PATHS[candidate] === path);
  return tab ? tabRoute(tab) : DISCOVER_ROUTE;
}

function decodeRecipeId(encodedId: string): string | null {
  try {
    return decodeURIComponent(encodedId) || null;
  } catch {
    return null;
  }
}
