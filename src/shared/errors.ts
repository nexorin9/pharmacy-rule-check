import type { SourceRef } from './types.js';

export interface ErrorCatalogEntry {
  message: string;
  advice: string;
}

/** 错误码 → 人读说明 → 处置建议。UI 与 CLI 共用同一张表。 */
export const ERROR_CATALOG: Record<string, ErrorCatalogEntry> = Object.freeze({
  E1001: { message: '规则文件无法解析', advice: '检查 YAML 缩进与冒号后，把修正后的文件重新投递到 rules-inbox/' },
  E1002: { message: '规则字段缺失或类型不符', advice: '补齐 rule_id / action / applies_to / condition / effect / basis 字段' },
  E1003: { message: '动作类别越界', advice: 'action 只能取发药 / 摆药 / 拆零 / 库存扣减 / 退药之一' },
  E2001: { message: '动作类别无法映射', advice: '在规则中使用字典登记的动作类别名称或英文码' },
  E2002: { message: '条件键名不在白名单', advice: '改用目录字段或规则字段白名单内的键名，不支持的条件会显式报错' },
  E2003: { message: '药品属性枚举无法映射', advice: '核对院内药品目录的 tier / dosage_form 字段取值' },
  E3001: { message: '依据来源缺失', advice: '为规则补齐 basis.source（制度或厂商实施单）' },
  E3002: { message: '依据条款缺失', advice: '为规则补齐 basis.clause（条款或段落）' },
  E3003: { message: '院内药品码未被目录解析', advice: '确认该药已在药房系统目录内，或修正规则中的院内码' },
  E4001: { message: '药房接口凭据位错误', advice: '核对 PHARMACY_BASE_URL / PHARMACY_API_TOKEN 后重试' },
  E4002: { message: '药房接口不存在', advice: '请信息科确认 /api/v1 路径与版本' },
  E4003: { message: '药房接口暂时不可用', advice: '稍后重试；本次相关结论不会产出，运行状态为 degraded' },
  E4004: { message: '药房接口响应体无法解析', advice: '请信息科核对响应字段与 spec.md §2 的约定' },
  E5001: { message: '模型配置缺失', advice: '补齐 MODEL_BASE_URL / MODEL_API_KEY / MODEL_NAME / MODEL_TIMEOUT_MS' },
  E5002: { message: '模型响应不符合结构化协议', advice: '检查端点是否支持 response_format 与 JSON Schema，本批结论整批未判定' },
  E5003: { message: '模型调用超时', advice: '提高 MODEL_TIMEOUT_MS 或检查院内模型服务连通性' },
  E6001: { message: '无采纳决策，拒绝生成下发包', advice: '先在结论列表中逐条勾选采纳，再生成规则包' },
  E6002: { message: '规则包含阻断项，整包拒绝落盘', advice: '处理 C1/C2/C3/C6 阻断结论后再生成包' },
  E6003: { message: '规则包回执被拒绝', advice: '按 rejected 原因修订规则集；本地版本号保持不变' },
  E6004: { message: '规则包下发超过重试上限', advice: '记录已置 pending_writeback，原幂等键保留，可在恢复后续跑' },
  E7001: { message: '本地动作不在白名单', advice: '仅允许 scan / view_logs / publish / terminate 四个动作' },
  E7002: { message: '已有扫描在进行', advice: '等待当前扫描结束或先终止，再重新触发' },
  E8001: { message: '输入文件编码无法识别', advice: '提供 UTF-8 或 GBK 编码的规则 / 目录文件' },
});

export class AppError extends Error {
  readonly code: string;
  readonly source?: SourceRef;
  readonly detail?: string;

  constructor(code: string, detail?: string, source?: SourceRef) {
    const entry = ERROR_CATALOG[code];
    super(`${code} ${entry?.message ?? '未知错误'}${detail ? `: ${detail}` : ''}`);
    this.name = 'AppError';
    this.code = code;
    this.detail = detail;
    this.source = source;
  }

  get advice(): string {
    return ERROR_CATALOG[this.code]?.advice ?? '请查看运行日志定位原因';
  }
}

export function describeError(code: string): ErrorCatalogEntry {
  const entry = ERROR_CATALOG[code];
  if (!entry) throw new AppError('E7001', `未登记的错误码 ${code}`);
  return entry;
}
