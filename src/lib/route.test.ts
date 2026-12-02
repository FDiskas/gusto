import { describe, expect, test } from 'bun:test';
import { DISCOVER_ROUTE, parseRoute, recipeRoute, routeToPath, tabRoute } from '@/lib/route';

describe('parseRoute', () => {
  test('root opens discover', () => {
    expect(parseRoute('/')).toEqual(DISCOVER_ROUTE);
  });

  test('tab paths open their tab', () => {
    expect(parseRoute('/fridge')).toEqual(tabRoute('fridge'));
    expect(parseRoute('/saved')).toEqual(tabRoute('saved'));
  });

  test('trailing slash is ignored', () => {
    expect(parseRoute('/saved/')).toEqual(tabRoute('saved'));
  });

  test('recipe path carries the recipe id', () => {
    expect(parseRoute('/recipes/abc123')).toEqual(recipeRoute('abc123'));
  });

  test('recipe id is URL decoded', () => {
    expect(parseRoute('/recipes/a%2Fb%20c')).toEqual(recipeRoute('a/b c'));
  });

  test('recipe path without id falls back to discover', () => {
    expect(parseRoute('/recipes/')).toEqual(DISCOVER_ROUTE);
  });

  test('malformed encoding falls back to discover', () => {
    expect(parseRoute('/recipes/%E0%A4%A')).toEqual(DISCOVER_ROUTE);
  });

  test('unknown path falls back to discover', () => {
    expect(parseRoute('/nope')).toEqual(DISCOVER_ROUTE);
  });
});

describe('routeToPath', () => {
  test('round-trips every kind of route', () => {
    const routes = [DISCOVER_ROUTE, tabRoute('fridge'), tabRoute('saved'), recipeRoute('a/b c')];
    for (const route of routes) expect(parseRoute(routeToPath(route))).toEqual(route);
  });
});
