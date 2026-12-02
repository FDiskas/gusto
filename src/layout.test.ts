import { readFileSync } from 'node:fs';
import { expect, test } from 'bun:test';

/** Page-wide max widths. Dialog widths (`max-w-md`, `max-w-xl`) are fine; page content must use PageContainer. */
const PAGE_WIDTH_CLASS = /max-w-(2xl|3xl|4xl|5xl|6xl|7xl|312|\[\d+rem\]|screen)/;
const SHARED_CONTAINER_FILE = 'PageContainer.tsx';

test('page content width is defined only in PageContainer, so pages cannot drift apart', () => {
  const offenders = [...new Bun.Glob('**/*.tsx').scanSync('src')]
    .filter((file) => !file.endsWith(SHARED_CONTAINER_FILE))
    .filter((file) => PAGE_WIDTH_CLASS.test(readFileSync(`src/${file}`, 'utf8')));

  expect(offenders).toEqual([]);
});
