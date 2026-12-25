import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../src/shared/errors.js';
import { canonicalJson } from '../../src/shared/hash.js';
import type { Finding, ModelCallMeta, RuleBundle, RunStatus } from '../../src/shared/types.js';
import { Repository } from '../../src/state/repository.js';

function makeFinding(id: string, overrides: Partial<Finding> = {}): Finding {
  return {
    id,
    rule_id: `R-${id}`,
    code: 'C9',
    severity: 'warning',
    title: '条件互斥',
    detail: '规则条件互斥',
    source_ref: { file: 'outpatient.yaml', line: 12 },
    source: 'model',
    ...overrides,
  };
}

function makeBundle(idempotencyKey: string): RuleBundle {
  return {
    bundle_id: 'bundle-1',
    rule_set_id: 'rs-1',
    version: 'v1',
    generated_at: '2026-11-10T10:00:00.000Z',
    source_hash: 'src-sha-1',
    rules: [{
      rule_id: 'R-1',
      scope: 'outpatient_pharmacy',
      action: 'dispensing',
      applies_to: ['A001'],
      condition: {},
      effect: {},
      basis: { source: '院内制度 §1', clause: '1.2' },
      source_ref: { file: 'outpatient.yaml', line: 12 },
    }],
    catalog_refs: ['A001'],
    bundle_sha256: 'bundle-sha-1',
    idempotency_key: idempotencyKey,
  };
}

describe('Repository · 状态库与留痕（task 13 proof）', () => {
  let dir: string;
  let repo: Repository;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'prc-repository-'));
    repo = new Repository(join(dir, 'state.db'));
  });

  afterEach(() => {
    repo.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('run 四个出口 completed / degraded / error / terminated 都可到达', () => {
    const exits: RunStatus[] = ['completed', 'degraded', 'error', 'terminated'];
    exits.forEach((exit, index) => {
      const runId = `run-${index}`;
      repo.createRun(runId, 'rs-1');
      expect(repo.getRun(runId)?.status).toBe('triggered');
      repo.transitionRun(runId, 'running');
      repo.transitionRun(runId, exit);
      expect(repo.getRun(runId)?.status).toBe(exit);
    });
  });

  it('running 经 pending_writeback 才能回到 completed / degraded', () => {
    repo.createRun('run-pending', 'rs-1');
    repo.transitionRun('run-pending', 'running');
    repo.transitionRun('run-pending', 'pending_writeback');
    expect(repo.listPendingWriteback().map((run) => run.run_id)).toEqual(['run-pending']);
    repo.transitionRun('run-pending', 'completed');
    expect(repo.getRun('run-pending')?.status).toBe('completed');
    expect(repo.listPendingWriteback()).toEqual([]);
  });

  it('非法迁移抛 AppError 而不是静默改写', () => {
    repo.createRun('run-illegal', 'rs-1');
    expect(() => repo.transitionRun('run-illegal', 'completed')).toThrow(AppError);
    expect(() => repo.transitionRun('run-illegal', 'completed')).toThrow(/非法状态迁移/);
    expect(repo.getRun('run-illegal')?.status).toBe('triggered');

    repo.transitionRun('run-illegal', 'running');
    expect(() => repo.transitionRun('run-illegal', 'triggered')).toThrow(AppError);
    repo.transitionRun('run-illegal', 'terminated');
    expect(() => repo.transitionRun('run-illegal', 'running')).toThrow(AppError);
    expect(() => repo.transitionRun('run-missing', 'running')).toThrow(AppError);
  });

  it('audit 只增不改：连续追加两条，旧记录不被覆盖', () => {
    repo.createRun('run-audit', 'rs-1');
    const base = {
      run_id: 'run-audit',
      rule_set_id: 'rs-1',
      source_hash: 'src-sha',
      rule_count: 3,
      status: 'running',
    };
    repo.recordAudit({ ...base, id: 'audit-1', at: '2026-11-10T10:00:00.000Z' });
    repo.recordAudit({ ...base, id: 'audit-2', status: 'completed', at: '2026-11-10T11:00:00.000Z' });

    const entries = repo.listAudit('run-audit');
    expect(entries.map((entry) => entry.id)).toEqual(['audit-1', 'audit-2']);
    expect(entries[0]?.status).toBe('running');
    expect(repo.listAudit().length).toBe(2);
    entries[0]!.status = 'tampered';
    expect(repo.listAudit('run-audit')[0]?.status).toBe('running');
  });

  it('findings 批量写入按 id 幂等，重复写入不新增也不覆盖', () => {
    repo.createRun('run-findings', 'rs-1');
    const first = makeFinding('f-1');
    const second = makeFinding('f-2');
    repo.saveFindings('run-findings', [first, second]);
    repo.saveFindings('run-findings', [makeFinding('f-1', { detail: '被篡改的详情' }), makeFinding('f-3')]);

    const rows = repo.listFindings('run-findings');
    expect(rows.map((finding) => finding.id)).toEqual(['f-1', 'f-2', 'f-3']);
    expect(rows.find((finding) => finding.id === 'f-1')?.detail).toBe('规则条件互斥');
    expect(repo.allRows('findings').length).toBe(3);
  });

  it('model_calls 落库含元数据且不含 token 与 prompt 全文', () => {
    const meta = {
      request_id: 'req-1',
      rule_set_id: 'rs-1',
      model: 'hunyuan',
      base_url_host: 'model.internal',
      prompt_hash: 'prompt-sha-1',
      latency_ms: 123,
      status: 'ok',
      attempt: 1,
      token: 'sk-token-should-never-persist',
      prompt: '请分析以下规则的语义冲突并输出 JSON',
    } as unknown as ModelCallMeta;
    repo.recordModelCall(meta);

    const rows = repo.allRows('model_calls');
    expect(rows.length).toBe(1);
    expect(rows[0]?.['model']).toBe('hunyuan');
    expect(rows[0]?.['prompt_hash']).toBe('prompt-sha-1');
    expect(rows[0]?.['latency_ms']).toBe(123);
    expect(rows[0]?.['status']).toBe('ok');
    expect(rows[0]?.['attempt']).toBe(1);
    const dump = canonicalJson(rows);
    expect(dump).not.toContain('sk-token-should-never-persist');
    expect(dump).not.toContain('请分析以下规则的语义冲突并输出 JSON');
    expect(Object.keys(rows[0] ?? {})).not.toContain('token');
    expect(Object.keys(rows[0] ?? {})).not.toContain('prompt');
  });

  it('bundle 按幂等键去重，回执状态更新且不改原包体', () => {
    repo.createRun('run-bundle', 'rs-1');
    const bundle = makeBundle('key-1');
    repo.saveBundle('run-bundle', bundle);
    repo.saveBundle('run-bundle', bundle, 'applied', 'receipt-1');

    expect(repo.allRows('bundles').length).toBe(1);
    const stored = repo.getBundleByKey('key-1');
    expect(stored?.status).toBe('applied');
    expect(stored?.receiptId).toBe('receipt-1');
    expect(stored?.appliedAt).toBeDefined();
    expect(stored?.bundle.bundle_sha256).toBe('bundle-sha-1');
    expect(repo.getLatestAppliedBundle('rs-1')?.idempotencyKey).toBe('key-1');
    expect(repo.getLatestAppliedBundle('rs-other')).toBeUndefined();
  });

  it('baseline 可替换读取；allRows 拒绝白名单外表名', () => {
    repo.replaceRulesetBaseline('rs-1', '[{"rule_id":"R-1"}]');
    expect(repo.getRulesetBaseline('rs-1')).toBe('[{"rule_id":"R-1"}]');
    repo.replaceRulesetBaseline('rs-1', '[{"rule_id":"R-2"}]');
    expect(repo.getRulesetBaseline('rs-1')).toBe('[{"rule_id":"R-2"}]');
    expect(repo.getRulesetBaseline('rs-other')).toBeUndefined();
    expect(() => repo.allRows('runs; DROP TABLE runs')).toThrow(AppError);
    expect(repo.allRows('runs').length).toBe(0);
  });
});
