/**
 * 采集真实终端会话输出与真实导出规则包片段的截图。
 * 文本内容全部来自本轮真实 CLI 执行与真实 out/ 产物，不手写伪造。
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const shotsDir = join(root, 'docs', 'screenshots');
const buildDir = join(shotsDir, '.build');

function run(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', shell: false });
  const combined = String(r.stdout ?? '') + String(r.stderr ?? '');
  return combined.split('\n').filter((l) => !l.includes('ExperimentalWarning') && !l.includes('--trace-warnings')).join('\n');
}

const scanOutput = run('npx', ['tsx', 'src/cli/index.ts', 'scan', '--rules', 'tests/fixtures/rules', '--catalog', 'tests/fixtures/catalog.csv']).trim();
const bundleRaw = readFileSync(join(root, 'out', 'bundle.json'), 'utf8');
const bundleLines = bundleRaw.split('\n');
const bundleFragment = bundleLines.slice(0, 26).join('\n') + '\n  …（共 ' + bundleLines.length + ' 行）';
const shaLine = readFileSync(join(root, 'out', 'bundle.json.sha256'), 'utf8').trim();

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function page(title, body) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<title>${title}</title>
<style>
:root{--bg:#F7F8F8;--card:#fff;--line:#E3E7EA;--ink:#1A1F24;--muted:#5B6670;--mono:ui-monospace,Consolas,monospace}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font-family:-apple-system,"Microsoft YaHei",sans-serif;padding:32px}
.wrap{max-width:1240px;margin:0 auto}h1{font-size:20px;margin:0 0 4px}.sub{font-size:13px;color:var(--muted);margin:0 0 20px}
pre{background:#111820;color:#D7E0E8;border-radius:8px;padding:20px 22px;font-family:var(--mono);font-size:12.5px;line-height:1.6;overflow:hidden;white-space:pre-wrap;word-break:break-all;margin:0}
.tag{display:inline-block;font-family:var(--mono);font-size:12px;color:#067647;background:#ECFDF3;border:1px solid #ABEFC6;border-radius:4px;padding:2px 8px;margin-left:8px}
.legend{font-size:12px;color:var(--muted);margin-top:14px}
</style></head><body><div class="wrap"><h1>${title}<span class="tag">真实运行产物</span></h1>
<p class="sub">本页文本直接取自本轮 CLI 执行回显与 out/ 导出文件，未经手工改写。</p>
<pre>${body}</pre><p class="legend">来源：pharmacy-rule-check · round_087_20261110_223901</p></div></body></html>`;
}

writeFileSync(join(buildDir, 'console.html'), page('scan 终端会话输出', esc(scanOutput)), 'utf8');
writeFileSync(join(buildDir, 'bundle.html'), page('导出规则包片段与校验文件', esc(bundleFragment) + '\n\n# bundle.json.sha256\n' + esc(shaLine)), 'utf8');

const chromeCandidates = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
];
const chrome = chromeCandidates.find((p) => existsSync(p));
for (const [html, out] of [
  ['console.html', '07-scan-console.png'],
  ['bundle.html', '08-bundle-fragment.png'],
]) {
  const url = pathToFileURL(join(buildDir, html)).href;
  const r = spawnSync(chrome, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
    '--force-device-scale-factor=1', '--window-size=1440,900', '--virtual-time-budget=1500',
    `--screenshot=${join(shotsDir, out)}`, url,
  ], { encoding: 'utf8', timeout: 30000 });
  process.stdout.write(`${out} ${existsSync(join(shotsDir, out)) ? 'OK' : 'FAIL'}\n`);
  if (!existsSync(join(shotsDir, out)) && r.stderr) process.stdout.write(r.stderr.slice(-300) + '\n');
}
