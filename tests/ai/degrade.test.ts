import { describe, expect, it } from 'vitest';
import { applyDegradation, classifyFailure, finalizeSemanticRerun, makeDegradeCause, needsSemanticRerun } from '../../src/ai/degrade.js';
import { AppError } from '../../src/shared/errors.js';
import type { BundleRule } from '../../src/shared/types.js';

function rule(ruleId: string, code: string): BundleRule {
  return {
    rule_id: ruleId,
    scope: 'outpatient_pharmacy',
    action: 'splitting',
    applies_to: [code],
    condition: { dosage_form: '缓释片' },
    effect: { allow: false },
    basis: { source: '制度', clause: '第3条' },
    source_ref: { file: 'rules/a.yaml', line: 3, quote: `rule_id: ${ruleId}` },
  };
}

const deterministicRules = [rule('R1-DET', 'YC001'), rule('R2-SEMANTIC', 'YC002')];

describe('模型不可达降级路径', () => {
  it('模型超时 → run=degraded 而非 completed', () => {
    const cause = makeDegradeCause(new AppError('E5003', 'timeout'));
    const result = applyDegradation({
      run_id: 'RUN-1',
      rule_set_id: 'RS-1',
      deterministic_rules: deterministicRules,
      cause,
    });

    expect(result.run.status).toBe('degraded');
    expect(result.run.status).not.toBe('completed');
    expect(result.run.degraded_reason).toContain('timeout');
    expect(result.audit.status).toBe('degraded');
    expect(result.audit.note).toContain('本次已降级');
    expect(needsSemanticRerun(result)).toBe(true);
  });

  it('下发包只含 C1–C8 确定性通过子集', () => {
    const result = applyDegradation({
      run_id: 'RUN-2',
      rule_set_id: 'RS-1',
      deterministic_rules: deterministicRules,
      semantic_rule_ids: ['R2-SEMANTIC'],
      cause: makeDegradeCause(new AppError('E5002', 'schema 校验失败')),
    });

    expect(result.bundle.semantic_included).toBe(false);
    expect(result.bundle.rules.map((item) => item.rule_id)).toEqual(['R1-DET']);
    expect(result.bundle.catalog_refs).toEqual(['YC001']);
  });

  it('降级不产生未确认采纳记录', () => {
    const result = applyDegradation({
      run_id: 'RUN-3',
      rule_set_id: 'RS-1',
      deterministic_rules: deterministicRules,
      cause: makeDegradeCause(new AppError('E5003', 'connect failed')),
    });

    expect(result.decisions.auto_adopted).toBe(false);
    expect(result.decisions.adoptions).toEqual([]);
    expect(result.semantic.pairs).toEqual([]);
  });

  it('失败阶段区分连接 / 超时 / 协议 / 校验', () => {
    expect(classifyFailure(new AppError('E5003', 'timeout'))).toBe('timeout');
    expect(classifyFailure(new AppError('E5003', 'connect failed'))).toBe('connect');
    expect(classifyFailure(new AppError('E5002', 'schema 校验失败'))).toBe('schema');
    expect(classifyFailure(new AppError('E5002', 'choices 缺失'))).toBe('protocol');
  });

  it('模型恢复后重跑只补语义项，确定性子集不重发', () => {
    const base = applyDegradation({
      run_id: 'RUN-4',
      rule_set_id: 'RS-1',
      deterministic_rules: deterministicRules,
      semantic_rule_ids: ['R2-SEMANTIC'],
      cause: makeDegradeCause(new AppError('E5003', 'timeout')),
    });
    const bundleBefore = base.bundle;
    const decisionsBefore = base.decisions;
    const pairs = [
      {
        rule_a: 'R1-DET',
        rule_b: 'R2-SEMANTIC',
        conflict_type: '效果互斥',
        reason: '同一药品的规则效果冲突。',
        evidence: [{ file: 'rules/a.yaml', line: 3, quote: 'rule_id: R1-DET' }],
        confidence: 0.9,
      },
    ];

    const rerun = finalizeSemanticRerun(base, { pairs, merges: [], undetermined: false, threshold: 0.7, metadata: {
      rule_set_id: 'RS-1', schema_valid: true, rejected_pairs: 0, collapsed: 0,
    } });

    expect(rerun.run.status).toBe('completed');
    expect(rerun.run.degraded_reason).toBeUndefined();
    expect(rerun.semantic.pairs).toEqual(pairs);
    expect(rerun.semantic.status).toBe('determined');
    expect(rerun.bundle).toBe(bundleBefore);
    expect(rerun.decisions).toBe(decisionsBefore);
    expect(needsSemanticRerun(rerun)).toBe(false);
  });
});
