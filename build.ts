import tailwind from 'bun-plugin-tailwind';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { PRERENDERED_ROOT_ATTRIBUTE } from './src/domain/constants';
import { renderSignedOutAppHtml } from './src/prerender';

const outdir = path.join(process.cwd(), 'dist');
await rm(outdir, { recursive: true, force: true });

const entrypoints = [...new Bun.Glob('src/**/*.html').scanSync()];

const result = await Bun.build({
  entrypoints,
  outdir,
  // Root-absolute asset URLs, so index.html also works when served for deep links like /recipes/<id>
  publicPath: '/',
  plugins: [tailwind],
  minify: true,
  target: 'browser',
  sourcemap: 'none',
  env: 'BUN_PUBLIC_*',
  define: {
    'process.env.NODE_ENV': JSON.stringify('production'),
  },
});

for (const output of result.outputs) {
  console.log(` ${path.relative(process.cwd(), output.path)}  ${(output.size / 1024).toFixed(1)} KB`);
}

/** Bun cannot resolve root-absolute URLs in HTML, so the PWA links are added after bundling. */
const PWA_HEAD_TAGS = `<link rel="manifest" href="/manifest.webmanifest" /><link rel="apple-touch-icon" href="/apple-touch-icon.png" />`;

for await (const publicFile of new Bun.Glob('**/*').scan('public')) {
  await Bun.write(path.join(outdir, publicFile), Bun.file(path.join('public', publicFile)));
}

const EMPTY_ROOT = '<div id="root"></div>';

/** Fills the empty root with the landing page HTML so search engines index real content */
function prerenderRoot(html: string): string {
  if (!html.includes(EMPTY_ROOT)) throw new Error(`dist/index.html has no ${EMPTY_ROOT} to prerender into`);
  const prerendered = `<div id="root" ${PRERENDERED_ROOT_ATTRIBUTE}>${renderSignedOutAppHtml()}</div>`;
  return html.replace(EMPTY_ROOT, prerendered);
}

const indexPath = path.join(outdir, 'index.html');
const indexHtml = await Bun.file(indexPath).text();
await Bun.write(indexPath, prerenderRoot(indexHtml.replace('</head>', `${PWA_HEAD_TAGS}</head>`)));

/** Stamps the service worker with this build, so the browser sees a new sw.js after every deploy and offers the update */
const swPath = path.join(outdir, 'sw.js');
const buildId = Bun.hash(await Bun.file(indexPath).text()).toString(36);
await Bun.write(swPath, (await Bun.file(swPath).text()).replace("'__BUILD_ID__'", `'${buildId}'`));
