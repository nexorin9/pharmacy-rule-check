import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RuleBundle } from '../../shared/types.js';
import { AppError } from '../../shared/errors.js';
import { canonicalJson } from '../../shared/hash.js';
import { buildBundle, type BuildBundleOptions } from './build.js';

export interface AtomicWriteResult {
  bundlePath: string;
  shaPath: string;
  summaryPath: string;
}

/**
 * 整包原子写：内存先构建完成，校验通过后才写临时文件并 rename。
 * 任一条不合法 → 整包不落盘，目录无半写文件、无临时文件残留。
 */
export function writeBundleAtomically(dir: string, options: BuildBundleOptions & { validate?: () => void }): AtomicWriteResult & { bundle: RuleBundle } {
  options.validate?.();
  const { bundle, counts } = buildBundle(options);
  mkdirSync(dir, { recursive: true });
  const bundlePath = join(dir, 'bundle.json');
  const shaPath = `${bundlePath}.sha256`;
  const summaryPath = join(dir, 'bundle.summary.json');
  const tempPaths = [`${bundlePath}.tmp-${process.pid}`, `${shaPath}.tmp-${process.pid}`, `${summaryPath}.tmp-${process.pid}`];
  try {
    writeFileSync(tempPaths[0]!, `${JSON.stringify(bundle, null, 2)}\n`, 'utf8');
    writeFileSync(tempPaths[1]!, `${bundle.bundle_sha256}  bundle.json\n`, 'utf8');
    writeFileSync(tempPaths[2]!, `${canonicalJson({ ...counts, bundle_sha256: bundle.bundle_sha256, idempotency_key: bundle.idempotency_key })}\n`, 'utf8');
    renameSync(tempPaths[0]!, bundlePath);
    renameSync(tempPaths[1]!, shaPath);
    renameSync(tempPaths[2]!, summaryPath);
  } catch (err) {
    for (const temp of tempPaths) if (existsSync(temp)) rmSync(temp, { force: true });
    throw new AppError('E6002', `整包落盘失败: ${String(err)}`);
  }
  return { bundlePath, shaPath, summaryPath, bundle };
}

export function verifyBundleOnDisk(dir: string): boolean {
  const bundlePath = join(dir, 'bundle.json');
  const shaPath = `${bundlePath}.sha256`;
  if (!existsSync(bundlePath) || !existsSync(shaPath)) return false;
  const body = readFileSync(bundlePath, 'utf8');
  const expected = readFileSync(shaPath, 'utf8').split(/\s+/)[0];
  const bundle = JSON.parse(body) as RuleBundle;
  return Boolean(expected && bundle.bundle_sha256 === expected);
}

export function listTemporaryFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((name) => name.includes('.tmp-'));
}
