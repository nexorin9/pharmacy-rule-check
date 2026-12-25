import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../src/shared/errors.js';
import type { Finding, RuleBundle } from '../../src/shared/types.js';
import { DecisionService, findingSummaryHash } from '../../src/state/decisions.js';
import { Repository } from '../../src/state/repository.js';

const RUN_ID = 'run-decision';

function makeFinding(id: string, source: Finding['source'] = 'model'): Finding {
  return {
    id,
    rule_id: `R-${id}`,
    code: 'C9',
    severity: 'warning',
    title: `结论 ${id}`,
    detail: `规则级判定 ${id}`,
    source_ref: { file: 'outpatient.yaml', line: 10 },
    source,
  };
}

function makeBundle(): RuleBundle {
  return {
    bundle_id: 'bundle-decision',
    rule_set_id: 'rs-1',
    version: 'v1',
    generated_at: '2026-11-10T10:00:00.000Z',
    source_hash: 'src-sha',
    rules: [{
      rule_id: 'R-f-1',
      scope: 'outpatient_pharmacy',
      action: 'dispensing',
      applies_to: ['A001'],
      condition: {},
      effect: {},
      basis: { source: '院内制度 §1', clause: '1.2' },
      source_ref: { file: 'outpatient.yaml', line: 10 },
    }],
    catalog_refs: ['A001'],
    bundle_sha256: 'bundle-sha',
    idempotency_key: 'key-decision',
  };
}

describe('DecisionService · 人工采纳决策流（task 27 proof）', () => {
  let dir: string;
  let repo: Repository;
  let service: DecisionService;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'prc-decisions-'));
    repo = new Repository(join(dir, 'state.db'));
    service = new DecisionService(repo);
    repo.createRun(RUN_ID, 'rs-1');
  });

  afterEach(() => {
    repo.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('模型结论默认未采纳', () => {
    const finding = makeFinding('f-1');
    repo.saveFindings(RUN_ID, [finding]);
    expect(service.getAdoptedFindings(RUN_ID, [finding])).toEqual([]);
    expect(service.withDecisionState(RUN_ID, [finding])[0]?.decision).toBeUndefined();
    expect(repo.listDecisions(RUN_ID)).toEqual([]);
  });

  it('逐条采纳后进待下发集合，且记录摘要哈希', () => {
    const first = makeFinding('f-1');
    const second = makeFinding('f-2');
    repo.saveFindings(RUN_ID, [first, second]);
    service.adopt(RUN_ID, first, '主管甲', '2026-11-10T10:00:00.000Z');
    service.adopt(RUN_ID, second, '主管甲', '2026-11-10T10:01:00.000Z');

    const adopted = service.getAdoptedFindings(RUN_ID, [first, second]);
    expect(adopted.map((finding) => finding.id)).toEqual(['f-1', 'f-2']);
    expect(adopted.every((finding) => finding.decision === 'adopted')).toBe(true);
    expect(() => service.assertHasAdoption(adopted)).not.toThrow();

    const records = repo.listDecisions(RUN_ID);
    expect(records.map((record) => record.decision)).toEqual(['adopt', 'adopt']);
    expect(records[0]?.finding_hash).toBe(findingSummaryHash(first));
    expect(records[0]?.operator).toBe('主管甲');
    expect(records[0]?.at).toBe('2026-11-10T10:00:00.000Z');
  });

  it('零勾选时拒绝生成下发包（E6001），不产出空包', () => {
    const finding = makeFinding('f-1');
    repo.saveFindings(RUN_ID, [finding]);
    service.ignore(RUN_ID, finding, '主管乙', '2026-11-10T10:00:00.000Z');

    const adopted = service.getAdoptedFindings(RUN_ID, [finding]);
    expect(adopted).toEqual([]);
    try {
      service.assertHasAdoption(adopted);
      throw new Error('应抛出 E6001');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe('E6001');
    }
  });

  it('撤回采纳后该条退出待下发集合，决策记录只增不改', () => {
    const first = makeFinding('f-1');
    const second = makeFinding('f-2');
    repo.saveFindings(RUN_ID, [first, second]);
    const adoption = service.adopt(RUN_ID, first, '主管甲', '2026-11-10T10:00:00.000Z');
    service.adopt(RUN_ID, second, '主管甲', '2026-11-10T10:01:00.000Z');
    service.withdraw(RUN_ID, first, '主管丙', '2026-11-10T12:00:00.000Z');

    expect(service.getAdoptedFindings(RUN_ID, [first, second]).map((finding) => finding.id)).toEqual(['f-2']);
    const records = repo.listDecisions(RUN_ID);
    expect(records.map((record) => record.decision)).toEqual(['adopt', 'adopt', 'withdraw']);
    expect(records[0]).toMatchObject({
      id: adoption.id,
      operator: '主管甲',
      finding_hash: findingSummaryHash(first),
      decision: 'adopt',
    });
    expect(records[2]?.operator).toBe('主管丙');
    expect(records[2]?.finding_hash).toBe(findingSummaryHash(first));
  });

  it('已下发包不因撤回回滚：包体与 applied 状态保持不变', () => {
    const finding = makeFinding('f-1');
    service.adopt(RUN_ID, finding, '主管甲', '2026-11-10T10:00:00.000Z');
    const bundle = makeBundle();
    repo.saveBundle(RUN_ID, bundle, 'applied', 'receipt-1');
    const before = repo.getBundleByKey('key-decision');

    service.withdraw(RUN_ID, finding, '主管丙', '2026-11-10T12:00:00.000Z');

    const after = repo.getBundleByKey('key-decision');
    expect(after?.status).toBe('applied');
    expect(after?.receiptId).toBe('receipt-1');
    expect(after?.bundle).toEqual(before?.bundle);
    expect(repo.getLatestAppliedBundle('rs-1')?.idempotencyKey).toBe('key-decision');
    expect(service.getAdoptedFindings(RUN_ID, [finding])).toEqual([]);
  });
});
