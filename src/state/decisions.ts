import { randomUUID } from 'node:crypto';
import { AppError } from '../shared/errors.js';
import { canonicalJson, sha256 } from '../shared/hash.js';
import type { DecisionRecord, Finding } from '../shared/types.js';
import type { Repository } from './repository.js';

/** 结论摘要哈希：只覆盖判定内容字段，不含操作人与时间，便于审计复查。 */
export function findingSummaryHash(finding: Finding): string {
  return sha256(canonicalJson({
    id: finding.id,
    rule_id: finding.rule_id,
    code: finding.code,
    severity: finding.severity,
    title: finding.title,
    detail: finding.detail,
  }));
}

function now(): string {
  return new Date().toISOString();
}

/**
 * 人工采纳决策流。模型结论默认未采纳；只有 adopt 记录进入待下发集合。
 * 所有决策只增不改，撤回通过追加 withdraw 记录实现，已落盘的下发包不受影响。
 */
export class DecisionService {
  constructor(private readonly repo: Repository) {}

  /** 按插入顺序取最后一条决策；无记录即未采纳。 */
  latestDecision(runId: string, findingId: string): DecisionRecord | undefined {
    const matching = this.repo.listDecisions(runId).filter((record) => record.finding_id === findingId);
    return matching[matching.length - 1];
  }

  /** 把库内决策状态回填到结论；没有任何决策时一律保持未采纳。 */
  withDecisionState(runId: string, findings: Finding[]): Finding[] {
    return findings.map((finding) => {
      const latest = this.latestDecision(runId, finding.id);
      const decision = latest?.decision === 'adopt' ? 'adopted'
        : latest?.decision === 'ignore' ? 'ignored'
          : latest?.decision === 'withdraw' ? 'withdrawn'
            : undefined;
      return { ...finding, decision };
    });
  }

  /** 待下发集合：仅含最后状态为采纳的结论。 */
  getAdoptedFindings(runId: string, findings: Finding[]): Finding[] {
    return this.withDecisionState(runId, findings).filter((finding) => finding.decision === 'adopted');
  }

  /** 零勾选闸门：空集合直接拒绝生成下发包（E6001），不产出空包。 */
  assertHasAdoption(adopted: Finding[]): void {
    if (adopted.length === 0) throw new AppError('E6001');
  }

  adopt(runId: string, finding: Finding, operator: string, at = now()): DecisionRecord {
    return this.record(runId, finding, operator, at, 'adopt');
  }

  ignore(runId: string, finding: Finding, operator: string, at = now()): DecisionRecord {
    return this.record(runId, finding, operator, at, 'ignore');
  }

  /** 撤回采纳：优先引用原采纳记录；无原记录时仍追加一条 withdraw。 */
  withdraw(runId: string, target: Finding | string, operator: string, at = now()): DecisionRecord {
    const findingId = typeof target === 'string' ? target : target.id;
    const prior = this.latestDecision(runId, findingId);
    if (prior) return this.repo.withdrawDecision(prior.id, operator, at);
    const record: DecisionRecord = {
      id: `dec-${randomUUID()}`,
      run_id: runId,
      finding_id: findingId,
      operator,
      at,
      decision: 'withdraw',
      finding_hash: typeof target === 'string' ? '' : findingSummaryHash(target),
    };
    this.repo.recordDecision(record);
    return record;
  }

  private record(
    runId: string,
    finding: Finding,
    operator: string,
    at: string,
    decision: 'adopt' | 'ignore',
  ): DecisionRecord {
    const record: DecisionRecord = {
      id: `dec-${randomUUID()}`,
      run_id: runId,
      finding_id: finding.id,
      operator,
      at,
      decision,
      finding_hash: findingSummaryHash(finding),
    };
    this.repo.recordDecision(record);
    return record;
  }
}
