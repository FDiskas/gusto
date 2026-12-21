---

name: spa-routing-deep-links
description: Path-based client routing (/, /fridge, /saved, /recipes/:id) and what production needs so deep links work
keywords: [router, url, deep link, history, nginx, try_files, publicPath, share link, recipe link]
updated: 2026-12-02
---

### Rule / Fact

- Routes are real paths: `/` discover, `/fridge`, `/saved`, `/recipes/<recipeId>`. Parsing lives in `src/lib/route.ts` (pure, tested). `src/hooks/useRoute.ts` has `useRoute`, `navigate`, `goBackOr` on the History API, with no router dependency.
- Modals (editor, family) are state, not routes.
- A recipe link whose id is missing after sync redirects to `/` (replace) with a toast. Signed-out visitors see the landing page and the URL is kept, so the recipe opens right after login.
- Production needs two things: `nginx.conf` falls back to `/index.html` for extension-less paths (missing files stay 404), and `build.ts` sets `publicPath: '/'`. Without it, the built `index.html` used `./chunk-*.js` and broke on nested paths.

### Why

- The URL used to stay `/` on every screen, so a recipe could not be sent to someone.
- `src/index.ts` already serves index.html for `/*` in dev, so the nginx and publicPath gaps only show in production.

### How to apply

- New screen: add it to `route.ts` and its test, never to local state.
- Delete flow must `navigate(..., { replace: true })` in the same update that removes the recipe, or the not-found redirect fires for it.
- Recipe id is the Google Doc id, so a shared link only works for people who have the folder shared (see family sharing). Demo ids are local to the browser.

Related: [[mobile-app-shell-layout]], [[dokploy-docker-deploy]]
