/** 药房系统出站适配层：目录 / 流水只读，规则包幂等下发与回执轮询。 */
import { loadPharmacyConfig, type PharmacyConfig } from '../shared/config.js';
import { AppError } from '../shared/errors.js';
import type { CatalogItem, DispenseEvent, RuleBundle } from '../shared/types.js';
import { createHttpClient, type HttpClient, type HttpDeps } from './http.js';

/** 缺 packaging_code 的目录项：拆零类规则遇此药必须标「不可判定」。 */
export interface CatalogEntry extends CatalogItem {
  packaging_code_missing: boolean;
}

export interface CatalogRead {
  items: CatalogEntry[];
  missingPackagingCodes: string[];
}

export interface DispenseRead {
  items: DispenseEvent[];
}

export interface UnavailableSignal {
  scope: 'drug_catalog' | 'dispense_events' | 'rule_bundles';
  code: string;
  reason: string;
  at: string;
}

export interface Receipt {
  status: string;
  receipt_id?: string;
  reason?: string;
  version?: string;
  bundle_id?: string;
  bundle_sha256?: string;
}

export interface PublishOutcome {
  status: 'accepted' | 'applied' | 'rejected' | 'pending';
  receipt_id?: string;
  reason?: string;
  /** 409 命中既有包：永不产生第二份生效版本。 */
  existing: boolean;
  /** 仅当回执已经 applied 时才代表生效版本。 */
  version?: string;
  bundle_id: string;
  bundle_sha256: string;
  idempotency_key: string;
  polls: number;
}

export interface PharmacyClientOptions extends HttpDeps {
  /** 显式注入配置时不读环境变量；便于测试与桌面设置面板。 */
  config?: PharmacyConfig;
  env?: NodeJS.ProcessEnv;
  onUnavailable?: (signal: UnavailableSignal) => void;
  pageSize?: number;
  maxPolls?: number;
  pollIntervalMs?: number;
}

const MAX_PAGES = 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requiredString(raw: Record<string, unknown>, key: string): string {
  const value = raw[key];
  if (typeof value !== 'string' || !value.trim()) {
    throw new AppError('E4004', `字段 ${key} 缺失或类型不符`);
  }
  return value;
}

function optionalString(raw: Record<string, unknown>, key: string): string | undefined {
  const value = raw[key];
  return typeof value === 'string' && value ? value : undefined;
}

function parseCatalogItem(raw: unknown): CatalogEntry {
  if (!isRecord(raw)) throw new AppError('E4004', '目录条目不是对象');
  const packaging = raw['packaging_code'];
  const packagingCode = typeof packaging === 'string' && packaging.trim() ? packaging : undefined;
  const entry: CatalogEntry = {
    code: requiredString(raw, 'code'),
    name: requiredString(raw, 'name'),
    spec: requiredString(raw, 'spec'),
    dosage_form: requiredString(raw, 'dosage_form'),
    unit: requiredString(raw, 'unit'),
    packaging_code_missing: packagingCode === undefined,
  };
  if (packagingCode !== undefined) entry.packaging_code = packagingCode;
  const tier = optionalString(raw, 'tier');
  if (tier !== undefined) entry.tier = tier;
  if (typeof raw['is_prescription'] === 'boolean') entry.is_prescription = raw['is_prescription'];
  if (typeof raw['is_active'] === 'boolean') entry.is_active = raw['is_active'];
  const updatedAt = optionalString(raw, 'updated_at');
  if (updatedAt !== undefined) entry.updated_at = updatedAt;
  return entry;
}

function parseDispenseEvent(raw: unknown): DispenseEvent {
  if (!isRecord(raw)) throw new AppError('E4004', '流水条目不是对象');
  const event: DispenseEvent = {
    event_id: requiredString(raw, 'event_id'),
    drug_code: requiredString(raw, 'drug_code'),
    action: requiredString(raw, 'action'),
    occurred_at: requiredString(raw, 'occurred_at'),
  };
  const ruleId = optionalString(raw, 'rule_id');
  if (ruleId !== undefined) event.rule_id = ruleId;
  const department = optionalString(raw, 'department');
  if (department !== undefined) event.department = department;
  return event;
}

export function isSplittingIndeterminable(code: string, catalog: CatalogRead): boolean {
  return catalog.items.some((item) => item.code === code && item.packaging_code_missing);
}

export function splittingIndeterminableCodes(catalog: CatalogRead): string[] {
  return catalog.items.filter((item) => item.packaging_code_missing).map((item) => item.code);
}

/** 规范请求体：只携带 spec.md §2 列出的字段，幂等键只走请求头。 */
export function toBundlePayload(bundle: RuleBundle): Record<string, unknown> {
  return {
    bundle_id: bundle.bundle_id,
    rule_set_id: bundle.rule_set_id,
    version: bundle.version,
    generated_at: bundle.generated_at,
    source_hash: bundle.source_hash,
    rules: bundle.rules.map((rule) => ({
      rule_id: rule.rule_id,
      scope: rule.scope,
      action: rule.action,
      applies_to: [...rule.applies_to],
      condition: rule.condition,
      effect: rule.effect,
      basis: rule.basis,
      source_ref: rule.source_ref,
    })),
    catalog_refs: [...bundle.catalog_refs],
  };
}

function extractReceiptId(payload: unknown, headers: Headers): string | undefined {
  if (isRecord(payload)) {
    const direct = optionalString(payload, 'receipt_id') ?? optionalString(payload, 'id');
    if (direct) return direct;
  }
  const fromHeader = headers.get('x-receipt-id') ?? headers.get('location');
  if (!fromHeader) return undefined;
  const last = fromHeader.split('/').filter(Boolean).pop();
  return last || undefined;
}

function parseReceipt(payload: unknown): Receipt {
  if (!isRecord(payload)) throw new AppError('E4004', '回执响应体不是对象');
  const status = requiredString(payload, 'status');
  const receipt: Receipt = { status };
  const receiptId = optionalString(payload, 'receipt_id');
  if (receiptId !== undefined) receipt.receipt_id = receiptId;
  const reason = optionalString(payload, 'reason');
  if (reason !== undefined) receipt.reason = reason;
  const version = optionalString(payload, 'version');
  if (version !== undefined) receipt.version = version;
  const bundleId = optionalString(payload, 'bundle_id');
  if (bundleId !== undefined) receipt.bundle_id = bundleId;
  const sha = optionalString(payload, 'bundle_sha256');
  if (sha !== undefined) receipt.bundle_sha256 = sha;
  return receipt;
}

function outcomeFromReceipt(
  bundle: RuleBundle,
  receipt: Receipt,
  receiptId: string,
  existing: boolean,
  polls: number,
): PublishOutcome {
  const outcome: PublishOutcome = {
    status: 'accepted',
    receipt_id: receiptId,
    existing,
    bundle_id: bundle.bundle_id,
    bundle_sha256: bundle.bundle_sha256,
    idempotency_key: bundle.idempotency_key,
    polls,
  };
  if (receipt.reason !== undefined) outcome.reason = receipt.reason;
  if (receipt.status === 'applied') {
    outcome.status = 'applied';
    // 生效版本以回执为准；rejected / accepted 均不产生生效版本。
    outcome.version = receipt.version ?? bundle.version;
  } else if (receipt.status === 'rejected') {
    outcome.status = 'rejected';
    if (!outcome.reason) outcome.reason = '药房系统拒绝该规则包';
  }
  return outcome;
}

export class PharmacyClient {
  private readonly http: HttpClient;
  private readonly config: PharmacyConfig;
  private readonly authHeaders: Record<string, string>;
  private readonly pageSize: number;
  private readonly maxPolls: number;
  private readonly pollIntervalMs: number;
  private readonly onUnavailable?: (signal: UnavailableSignal) => void;

  constructor(options: PharmacyClientOptions = {}) {
    this.config = options.config ?? loadPharmacyConfig(options.env);
    this.http = createHttpClient({
      fetch: options.fetch,
      now: options.now,
      sleep: options.sleep,
      timeoutMs: options.timeoutMs,
    });
    this.authHeaders = { Authorization: `Bearer ${this.config.token}` };
    this.pageSize = options.pageSize ?? 200;
    this.maxPolls = options.maxPolls ?? 10;
    this.pollIntervalMs = options.pollIntervalMs ?? 0;
    this.onUnavailable = options.onUnavailable;
  }

  get baseUrl(): string {
    return this.config.baseUrl;
  }

  private emitUnavailable(scope: UnavailableSignal['scope'], error: unknown): void {
    if (!(error instanceof AppError) || error.code !== 'E4003' || !this.onUnavailable) return;
    this.onUnavailable({
      scope,
      code: error.code,
      reason: error.detail ?? error.message,
      at: new Date(this.http.now()).toISOString(),
    });
  }

  private async paginate<T>(
    path: string,
    paramsForPage: (page: number) => URLSearchParams,
    parse: (raw: unknown) => T,
    scope: UnavailableSignal['scope'],
  ): Promise<T[]> {
    const all: T[] = [];
    try {
      for (let page = 1; page <= MAX_PAGES; page += 1) {
        const params = paramsForPage(page);
        const url = `${this.config.baseUrl}${path}?${params.toString()}`;
        const response = await this.http.get<{ items?: unknown }>(url, { headers: this.authHeaders });
        const items = response.body?.['items'];
        if (items === undefined) throw new AppError('E4004', `${path} 响应缺少 items 字段`);
        if (!Array.isArray(items)) throw new AppError('E4004', `${path} 的 items 不是数组`);
        if (items.length === 0) break;
        for (const item of items) all.push(parse(item));
      }
    } catch (error) {
      this.emitUnavailable(scope, error);
      throw error;
    }
    return all;
  }

  /** GET /api/v1/drug-catalog?updated_since=&page=&page_size=200，拉到空页为止。 */
  async readCatalog(updatedSince: string): Promise<CatalogRead> {
    const items = await this.paginate(
      '/api/v1/drug-catalog',
      (page) => {
        const params = new URLSearchParams();
        params.set('updated_since', updatedSince);
        params.set('page', String(page));
        params.set('page_size', String(this.pageSize));
        return params;
      },
      parseCatalogItem,
      'drug_catalog',
    );
    return {
      items,
      missingPackagingCodes: items.filter((item) => item.packaging_code_missing).map((item) => item.code),
    };
  }

  /** GET /api/v1/dispense-events?date=&page=，拉到空页为止。 */
  async readDispenseEvents(date: string): Promise<DispenseRead> {
    const items = await this.paginate(
      '/api/v1/dispense-events',
      (page) => {
        const params = new URLSearchParams();
        params.set('date', date);
        params.set('page', String(page));
        return params;
      },
      parseDispenseEvent,
      'dispense_events',
    );
    return { items };
  }

  async getReceipt(receiptId: string): Promise<Receipt> {
    const url = `${this.config.baseUrl}/api/v1/rule-bundles/${encodeURIComponent(receiptId)}`;
    const response = await this.http.get<unknown>(url, { headers: this.authHeaders });
    return parseReceipt(response.body);
  }

  private async waitForTerminal(receiptId: string, first?: Receipt): Promise<{ receipt: Receipt; polls: number }> {
    let receipt: Receipt;
    let polls = 0;
    if (first) {
      receipt = first;
    } else {
      receipt = await this.getReceipt(receiptId);
      polls = 1;
    }
    while (receipt.status === 'accepted' && polls < this.maxPolls) {
      await this.http.sleep(this.pollIntervalMs);
      receipt = await this.getReceipt(receiptId);
      polls += 1;
    }
    return { receipt, polls };
  }

  /** POST /api/v1/rule-bundles（Bearer + Idempotency-Key），随后轮询回执到终态。 */
  async publishBundle(bundle: RuleBundle): Promise<PublishOutcome> {
    const url = `${this.config.baseUrl}/api/v1/rule-bundles`;
    try {
      const response = await this.http.request<unknown>(url, {
        method: 'POST',
        headers: { ...this.authHeaders, 'Idempotency-Key': bundle.idempotency_key },
        body: toBundlePayload(bundle),
        allowedStatuses: [409],
      });

      if (response.status === 409) {
        const receiptId = extractReceiptId(response.body, response.headers);
        if (!receiptId) {
          throw new AppError('E6004', '409 幂等命中但未返回回执号，无法确认既有生效版本');
        }
        const { receipt, polls } = await this.waitForTerminal(receiptId);
        return outcomeFromReceipt(bundle, receipt, receiptId, true, polls);
      }

      if (response.status !== 202) {
        throw new AppError('E4004', `下发规则包期望 202，实际 ${response.status}`);
      }
      const accepted = parseReceipt(response.body);
      if (accepted.status !== 'accepted' || !accepted.receipt_id) {
        throw new AppError('E4004', '下发响应必须是 { status: accepted, receipt_id }');
      }
      const receiptId = accepted.receipt_id;
      const { receipt, polls } = await this.waitForTerminal(receiptId, undefined);
      return outcomeFromReceipt(bundle, receipt, receiptId, false, polls);
    } catch (error) {
      this.emitUnavailable('rule_bundles', error);
      throw error;
    }
  }
}
