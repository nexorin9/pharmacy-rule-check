/** 用 esbuild 打包截图入口：正式 App + 真实数据注入，产物放 docs/screenshots/.build/。 */
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const outDir = join(root, 'docs', 'screenshots', '.build');
mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [join(here, 'screenshot-entry.tsx')],
  bundle: true,
  outfile: join(outDir, 'screenshot-bundle.js'),
  loader: { '.css': 'css' },
  format: 'iife',
  target: 'chrome120',
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning',
});

const data = readFileSync(join(root, 'docs', 'screenshots', '.data.json'), 'utf8');
const template = readFileSync(join(here, 'screenshot.html'), 'utf8');
writeFileSync(join(outDir, 'index.html'), template.replace('__DATA__', data), 'utf8');
process.stdout.write('screenshot build ready: ' + outDir + '\n');
