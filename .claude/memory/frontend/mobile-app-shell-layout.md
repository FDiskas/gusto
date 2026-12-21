---

name: mobile-app-shell-layout
description: Signed-in app shell must be a fixed-height, non-scrolling page on mobile, or the header (logout) can disappear
keywords: [header, mobile, dvh, overflow, scroll, app shell, AppHeader, logout, min-h-screen]
updated: 2026-12-02
---

### Rule / Fact

- The signed-in shell in `src/App.tsx` uses an outer `h-dvh overflow-hidden` wrapper. The inner column scrolls only in `main`.
- `body` in `src/index.css` uses `min-h-dvh`, not `min-h-screen`.
- `AppHeader` has `shrink-0`. `App.tsx` calls `window.scrollTo(0, 0)` when `user` becomes set.

- The shell is full-screen on all breakpoints (no phone frame). Page content width and side padding are defined only in `PageContainer` (`src/components/PageContainer.tsx`). Landing, app header, tabs, the add-recipe button and the recipe view all use it, so they line up. `src/layout.test.ts` fails if another component hardcodes a page-wide `max-w-*`. Dialogs (`max-w-md`/`xl`) are exempt.

### Why

- A user on a real phone saw the page title but not the header (logout, sync). The header showed only while the sync banner was visible. Scrolling up did not help.
- Headless Chrome with a 390x844 mobile viewport could not reproduce it, so the exact root cause is unproven. This set of changes fixed it on the phone.

### How to apply

- Do not make the signed-in shell taller than the viewport (`min-h-screen`, `min-h-dvh` on the outer wrapper). The landing page is long and scrollable, the app shell must not be.
- If the header goes missing again, check the shell height first, then the device and browser (PWA or browser tab).

Related: [[pwa-setup]]
