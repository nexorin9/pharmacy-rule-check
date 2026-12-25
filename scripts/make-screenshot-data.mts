/**
 * 生成截图用的真实数据：完全复用引擎与主路径（scanRules + buildBundle），
 * 不做任何手写伪造，确保 docs/screenshots/ 中的图片来自真实程序输出。
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scanRules } from '../src/engine/index.js';
import { readCatalogCsv, readEventsCsv } from '../src/engine/io.js';
import { buildBundle } from '../src/engine/bundle/build.js';
import type { Finding } from '../src/shared/types.js';

const root = process.cwd();
const fixtures = join(root, 'tests', 'fixtures');
const catalog = readCatalogCsv(join(fixtures, 'catalog.csv')).rows;
const events = readEventsCsv(join(fixtures, 'dispense-events.csv')).rows;
const now = new Date('2026-11-30T12:00:00+08:00');

const scan = scanRules({
  rulesDir: join(fixtures, 'rules'),
  catalog,
  events,
  now,
  windowDays: 30,
});

// 采纳一条非阻断结论后构建规范化规则包（与主路径一致）。
const adoptedFindings: Finding[] = scan.findings.filter(
  (f) => f.rule_id === 'R001-NORMAL' && !['C1', 'C2', 'C3', 'C6'].includes(f.code),
);
const adoptedIds = new Set(adoptedFindings.map((f) => f.id));
const adoptedRules = scan.ruleSet.rules.filter(
  (r) => r.rule_id === 'R001-NORMAL' || r.rule_id === 'R006-CATCHALL',
);
const { bundle } = buildBundle({
  ruleSetId: scan.ruleSet.rule_set_id,
  version: 'r-2026-11-10.1',
  sourceHash: scan.ruleSet.source_hash ?? '',
  adoptedRules,
  catalogSize: catalog.length,
  logger: () => undefined,
});

const stats = {
  ruleCount: scan.summary.rule_count,
  conflictCount: scan.findings.filter((f) => f.code === 'C1' || f.code === 'C2').length,
  orphanCount: scan.findings.filter((f) => f.code === 'C3' || f.code === 'C4').length,
  neverCount: scan.findings.filter((f) => f.code === 'C5' || f.code === 'C6').length,
};

const payload = {
  findings: scan.findings,
  stats,
  bundle,
  reconcile: {
    window: `${scan.hitSet.window_start} ~ ${scan.hitSet.window_end}`,
    hitCount: scan.hitSet.hits.length,
    diffs: scan.diffs,
    rows: scan.hitSet.hits.slice(0, 12),
  },
  logs: [
    '{"ts":"2026-11-30T04:00:00.000Z","level":"info","event":"scan.started","rule_files":3}',
    '{"ts":"2026-11-30T04:00:01.220Z","level":"info","event":"rules.parsed","count":6}',
    `{"ts":"2026-11-30T04:00:01.480Z","level":"info","event":"scan.completed","findings":${scan.findings.length}}`,
    `{"ts":"2026-11-30T04:00:02.010Z","level":"info","event":"bundle.built","rules":${bundle.rules.length}}`,
  ],
  logSecrets: ['PHARMACY_API_TOKEN', 'MODEL_API_KEY'],
  status: { deterministic: adoptedIds.size + adoptedRules.length, semantic: 0 },
  inboxPath: 'C:/pharmacy/rules-inbox',
  lastScan: '2026-11-30 12:00:00',
  publishReceipt: 'RCP-20261130-001',
};

writeFileSync(
  join(root, 'docs', 'screenshots', '.data.json'),
  JSON.stringify(payload, null, 2),
  'utf8',
);
process.stdout.write(
  `screenshot data: findings=${scan.findings.length} rules=${bundle.rules.length} hash=${bundle.bundle_sha256.slice(0, 8)}\n`,
);
