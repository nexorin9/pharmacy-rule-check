/**
 * 用系统 Chrome 对真实渲染的界面截图（无设计稿、无占位图）。
 * 视口：1440 / 1024 / 768；另含空态、错态、加载态各一张。
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const shotsDir = join(root, 'docs', 'screenshots');
mkdirSync(shotsDir, { recursive: true });

const chromeCandidates = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chrome = chromeCandidates.find((p) => existsSync(p));
if (!chrome) throw new Error('未找到 Chrome/Edge，无法采集真实截图');

const pageUrl = pathToFileURL(join(shotsDir, '.build', 'index.html')).href;
const shots = [
  { file: '01-main-1440.png', w: 1440, h: 900, query: 'mode=full' },
  { file: '02-main-1024.png', w: 1024, h: 800, query: 'mode=full' },
  { file: '03-main-768.png', w: 768, h: 900, query: 'mode=full&narrow=1' },
  { file: '04-empty-state.png', w: 1440, h: 900, query: 'mode=empty' },
  { file: '05-error-state.png', w: 1440, h: 900, query: 'mode=error' },
  { file: '06-loading-state.png', w: 1440, h: 900, query: 'mode=loading' },
];

for (const shot of shots) {
  const out = join(shotsDir, shot.file);
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    `--window-size=${shot.w},${shot.h}`,
    '--virtual-time-budget=4000',
    `--screenshot=${out}`,
    `${pageUrl}?${shot.query}`,
  ];
  const result = spawnSync(chrome, args, { encoding: 'utf8', timeout: 30000 });
  const ok = existsSync(out);
  process.stdout.write(`${shot.file} ${ok ? 'OK' : 'FAIL'} (${shot.w}x${shot.h})\n`);
  if (!ok && result.stderr) process.stdout.write(result.stderr.slice(-400) + '\n');
}
