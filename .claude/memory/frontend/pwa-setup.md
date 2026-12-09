---

name: pwa-setup
description: How the PWA (manifest, service worker, icons) is wired with the Bun bundler
keywords: [pwa, manifest, service worker, sw.js, public, icons, build.ts, bun html]
updated: 2026-12-10
---

### Rule / Fact

- Static PWA files live in `public/` (`manifest.webmanifest`, `sw.js`, PNG icons). `build.ts` copies them to `dist/` root and injects the manifest and apple-touch-icon `<link>` tags into `dist/index.html`.
- `src/hooks/useAppUpdate.ts` registers `/sw.js` (production only), re-checks for updates on focus and every 30 min, and shows `UpdateBanner` when a new worker waits. The tap sends `SKIP_WAITING`; the page reloads on `controllerchange`.
- `sw.js` is network-first (`cache: 'no-cache'`) for same-origin GET, with cache fallback offline. It has no `skipWaiting` on install.
- `build.ts` replaces `'__BUILD_ID__'` in `dist/sw.js` with a hash of `index.html`, so every deploy gives a different sw.js.
- `nginx.conf`: `no-cache` for everything except hashed `chunk-*.js|css` (immutable).

### Why

- Before this, sw.js never changed between deploys and nginx sent no Cache-Control, so a phone kept an old build until site data was cleared.
- Bun's HTML bundler fails with `Could not resolve` on root-absolute URLs (`/manifest.webmanifest`) in `src/index.html`. Relative URLs get hashed, which breaks the fixed names the manifest and service worker need.
- Dev server (`bun --hot`) has no manifest or service worker. Test the PWA with `bun run build` and a static server.

### How to apply

- Change `sw.js`: nothing to bump, the build id changes cache names. `activate` only deletes caches starting with `gusto-shell-` (the photo cache `gusto-doc-photos` must survive).
- New icon or static file: put it in `public/` and reference it with an absolute path.
