import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { executeAction, isAllowedAction } from '../../src/shared/actions.js';
import { credentialStatus } from '../../src/shared/config.js';
import { AppError } from '../../src/shared/errors.js';
import { canonicalJson } from '../../src/shared/hash.js';
import { createLogger } from '../../src/shared/logger.js';
import type { Finding, RuleBundle } from '../../src/shared/types.js';
import { Repository } from '../../src/state/repository.js';

const PHARMACY_TOKEN = 'sk-pharmacy-credential-987654321';
const MODEL_KEY = 'sk-model-credential-123456789';
const PATIENT_MARKERS = ['张伟', '住院号', '处方号', 'PATIENT-001'];
const PATIENT_FIELDS = /^(name|patient|patient_id|patient_name|patientid|住院号|姓名|处方号|处方编号|admission_no|prescription_no|id_card|idcard|mobile|phone|birth_date|gender|sex)$/i;

function collectKeys(value: unknown, keys: Set<string>): void {
  if (Array.isArray(value)) {
    value.forEach((item) => collectKeys(item, keys));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      keys.add(key);
      collectKeys(item, keys);
    }
    return;
  }
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      if (parsed && typeof parsed === 'object') collectKeys(parsed, keys);
    } catch {
      // 普通字符串不是 JSON，按值另行检查。
    }
  }
}

function allStateRows(repo: Repository): Array<Record<string, unknown>> {
  return repo.listTables().flatMap((table) => repo.allRows(table));
}

function makeFinding(): Finding {
  return {
    id: 'f-chain',
    rule_id: 'R-chain',
    code: 'C9',
    severity: 'warning',
    title: '规则条件互斥',
    detail: '规则级判定：条件键不在同一白名单',
    source_ref: { file: 'outpatient.yaml', line: 18 },
    source: 'model',
  };
}

function makeBundle(ruleSetId: string, key: string, basisSource: string): RuleBundle {
  return {
    bundle_id: 'bundle-chain',
    rule_set_id: ruleSetId,
    version: 'v1',
    generated_at: '2026-11-10T15:00:00.000Z',
    source_hash: 'src-sha-chain',
    rules: [{
      rule_id: 'R-chain',
      scope: 'outpatient_pharmacy',
      action: 'dispensing',
      applies_to: ['A001'],
      condition: {},
      effect: {},
      basis: { source: basisSource, clause: '第 2 条' },
      source_ref: { file: 'outpatient.yaml', line: 18 },
    }],
    catalog_refs: ['A001'],
    bundle_sha256: 'bundle-sha-chain',
    idempotency_key: key,
  };
}

describe('安全审计（task 34 proof）', () => {
  let dir: string;
  let repo: Repository;
  let originalToken: string | undefined;
  let originalKey: string | undefined;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'prc-security-'));
    repo = new Repository(join(dir, 'state.db'));
    originalToken = process.env.PHARMACY_API_TOKEN;
    originalKey = process.env.MODEL_API_KEY;
    process.env.PHARMACY_API_TOKEN = PHARMACY_TOKEN;
    process.env.MODEL_API_KEY = MODEL_KEY;
  });

  afterEach(() => {
    repo.close();
    rmSync(dir, { recursive: true, force: true });
    if (originalToken === undefined) delete process.env.PHARMACY_API_TOKEN;
    else process.env.PHARMACY_API_TOKEN = originalToken;
    if (originalKey === undefined) delete process.env.MODEL_API_KEY;
    else process.env.MODEL_API_KEY = originalKey;
  });

  it('凭据不落盘：日志脱敏、状态库无凭据、无 .env 产物', () => {
    const lines: string[] = [];
    const logger = createLogger({
      secrets: [PHARMACY_TOKEN, MODEL_KEY],
      sink: (line) => lines.push(line),
    });
    logger.info('scan', {
      PHARMACY_API_TOKEN: PHARMACY_TOKEN,
      MODEL_API_KEY: MODEL_KEY,
      note: `凭据 ${PHARMACY_TOKEN} 与 ${MODEL_KEY} 不得出现`,
      rule_set_id: 'rs-chain',
    });
    const logDump = lines.join('\n');
    expect(logDump).not.toContain(PHARMACY_TOKEN);
    expect(logDump).not.toContain(MODEL_KEY);
    expect(credentialStatus()).toMatchObject({ PHARMACY_API_TOKEN: true, MODEL_API_KEY: true });
    expect(canonicalJson(credentialStatus())).not.toContain(PHARMACY_TOKEN);

    repo.createRun('run-chain', 'rs-chain');
    repo.recordModelCall({
      request_id: 'req-chain',
      rule_set_id: 'rs-chain',
      model: 'hunyuan',
      base_url_host: 'model.internal',
      prompt_hash: 'prompt-sha-chain',
      latency_ms: 42,
      status: 'ok',
      attempt: 1,
    });
    const dump = canonicalJson(allStateRows(repo));
    expect(dump).not.toContain(PHARMACY_TOKEN);
    expect(dump).not.toContain(MODEL_KEY);
    expect(dump).not.toContain('api_key');
    expect(readdirSync(dir)).not.toContain('.env');
  });

  it('白名单外动作被拒：仅 scan / view_logs / publish / terminate 可用', () => {
    expect(isAllowedAction('scan')).toBe(true);
    expect(isAllowedAction('view_logs')).toBe(true);
    expect(isAllowedAction('publish')).toBe(true);
    expect(isAllowedAction('terminate')).toBe(true);
    expect(isAllowedAction('export_patient_data')).toBe(false);
    expect(executeAction('scan', () => 'ok')).toBe('ok');
    try {
      executeAction('export_patient_data', () => 'leaked');
      throw new Error('白名单外动作未被拒绝');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe('E7001');
    }
  });

  it('零患者维度数据断言：全部状态表无患者字段与患者取值', () => {
    repo.createRun('run-chain', 'rs-chain');
    repo.saveFindings('run-chain', [makeFinding()]);
    repo.recordDecision({
      id: 'dec-chain',
      run_id: 'run-chain',
      finding_id: 'f-chain',
      operator: '主管甲',
      at: '2026-11-10T16:00:00.000Z',
      decision: 'adopt',
      finding_hash: 'finding-hash-chain',
    });
    repo.saveBundle('run-chain', makeBundle('rs-chain', 'key-chain', '院内制度 §2'), 'applied', 'rcpt-chain');
    repo.recordAudit({
      id: 'audit-chain',
      run_id: 'run-chain',
      rule_set_id: 'rs-chain',
      source_hash: 'src-sha-chain',
      rule_count: 1,
      bundle_sha256: 'bundle-sha-chain',
      receipt_id: 'rcpt-chain',
      status: 'applied',
      at: '2026-11-10T17:00:00.000Z',
    });
    repo.replaceRulesetBaseline('rs-chain', '[{"rule_id":"R-chain","action":"dispensing"}]');

    const rows = allStateRows(repo);
    const keys = new Set<string>();
    collectKeys(rows, keys);
    const forbiddenKeys = [...keys].filter((key) => PATIENT_FIELDS.test(key));
    expect(forbiddenKeys).toEqual([]);
    const dump = canonicalJson(rows);
    PATIENT_MARKERS.forEach((marker) => expect(dump).not.toContain(marker));
  });

  it('审计链四问可答：哪次扫描 / 哪条制度 / 谁确认 / 何时下发与回执', () => {
    repo.createRun('run-chain', 'rs-chain');
    repo.saveFindings('run-chain', [makeFinding()]);
    repo.recordDecision({
      id: 'dec-chain',
      run_id: 'run-chain',
      finding_id: 'f-chain',
      operator: '主管甲',
      at: '2026-11-10T16:00:00.000Z',
      decision: 'adopt',
      finding_hash: 'finding-hash-chain',
    });
    repo.saveBundle('run-chain', makeBundle('rs-chain', 'key-chain', '院内制度 §2'), 'applied', 'rcpt-chain');
    repo.recordAudit({
      id: 'audit-chain',
      run_id: 'run-chain',
      rule_set_id: 'rs-chain',
      source_hash: 'src-sha-chain',
      rule_count: 1,
      bundle_sha256: 'bundle-sha-chain',
      receipt_id: 'rcpt-chain',
      status: 'applied',
      detail: '回执 applied',
      at: '2026-11-10T17:00:00.000Z',
    });

    // 1) 哪次扫描判定
    const audit = repo.listAudit('run-chain')[0];
    expect(audit?.run_id).toBe('run-chain');
    expect(repo.listFindings('run-chain')[0]?.id).toBe('f-chain');

    // 2) 依据哪条制度（从已落盘包体反查）
    const stored = repo.getBundleByKey('key-chain');
    expect(stored?.bundle.rules[0]?.basis.source).toBe('院内制度 §2');
    expect(stored?.ruleSetId).toBe('rs-chain');

    // 3) 谁确认
    const adopter = repo.listDecisions('run-chain').find((record) => record.decision === 'adopt');
    expect(adopter?.operator).toBe('主管甲');
    expect(adopter?.finding_id).toBe('f-chain');

    // 4) 何时下发、回执是否 applied
    expect(stored?.appliedAt).toBeDefined();
    expect(stored?.status).toBe('applied');
    expect(stored?.receiptId).toBe('rcpt-chain');
    expect(audit?.receipt_id).toBe('rcpt-chain');
    expect(repo.getLatestAppliedBundle('rs-chain')?.idempotencyKey).toBe('key-chain');
  });
});
