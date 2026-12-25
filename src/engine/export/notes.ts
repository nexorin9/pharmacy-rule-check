import type { Finding, Rule } from '../../shared/types.js';

export interface NotesMeta {
  generatedAt: string;
  ruleSetId: string;
  sourceFiles: string[];
}

const RISK_WORDS = ['诊断建议', '治疗建议', '用药剂量建议', '建议患者', '处方剂量'];

/**
 * 《规则冲突说明》四段成稿：依据 basis / 双方原文 / 归因 / 建议改法方向。
 * 命中诊疗风险词时该条说明不生成，只记提示。
 */
export function exportNotes(findings: Finding[], rules: Rule[], meta: NotesMeta): string {
  const ruleById = new Map(rules.map((rule) => [rule.rule_id, rule]));
  const sections: string[] = [];
  for (const finding of findings) {
    const rule = ruleById.get(finding.rule_id);
    if (!rule) continue;
    const evidence = (finding.evidence ?? [{ file: finding.source_ref.file, line: finding.source_ref.line, quote: finding.source_ref.quote ?? '' }])
      .map((e) => `- ${e.file}:${e.line} 「${e.quote}」`).join('\n');
    const draft = [
      `## ${finding.rule_id} · ${finding.title}`,
      '',
      `1. **依据**：${rule.basis?.source ?? '（待补制度来源）'} ${rule.basis?.clause ?? '（待补条款）'}`,
      `2. **双方原文**：${rule.rule_id} 第 ${rule.source_ref.line} 行「${rule.source_ref.quote ?? ''}」；证据：`,
      evidence,
      `3. **归因**：${finding.detail}`,
      `4. **建议改法方向**：${finding.advice ?? '请门诊药房主管逐条确认后再决定是否修订规则；本说明不替人勾选。'}`,
      '',
    ].join('\n');
    if (RISK_WORDS.some((word) => draft.includes(word))) {
      sections.push(`## ${finding.rule_id}\n\n> 归因草稿命中诊疗建议风险词，未生成成稿，转人工复核。\n`);
      continue;
    }
    sections.push(draft);
  }
  return `# 规则冲突说明\n\n生成时间：${meta.generatedAt}\n来源规则集：${meta.ruleSetId}\n来源文件：${meta.sourceFiles.join('、') || '（无）'}\n\n${sections.join('\n')}\n`;
}

export { RISK_WORDS };
