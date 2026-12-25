import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { RuleBundle } from '../../shared/types.js';
import { canonicalJson } from '../../shared/hash.js';

/** 规则包文件导出：与 POST /api/v1/rule-bundles 请求体同 schema，另存同名 .sha256。 */
export function exportBundlePack(file: string, bundle: RuleBundle): { path: string; shaPath: string } {
  mkdirSync(dirname(file), { recursive: true });
  const body = `${canonicalJson(bundle)}\n`;
  writeFileSync(file, body, 'utf8');
  const shaPath = `${file}.sha256`;
  writeFileSync(shaPath, `${bundle.bundle_sha256}  ${file.split(/[\\/]/).pop()}\n`, 'utf8');
  return { path: file, shaPath };
}
