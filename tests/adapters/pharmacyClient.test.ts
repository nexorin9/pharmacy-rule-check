import { describe, expect, it, vi } from 'vitest';
import { PharmacyClient, isSplittingIndeterminable, splittingIndeterminableCodes } from '../../src/adapters/pharmacyClient.js';
import { AppError } from '../../src/shared/errors.js';
import type { FetchResponseLike } from '../../src/adapters/http.js';

const CONFIG = { baseUrl: 'https://hospital.example.invalid', token: 'test-token' };
const UPDATED_SINCE = '2026-11-01T00:00:00Z';

function json(status: number, body: unknown, headers: Record<string, string> = {}): FetchResponseLike {
  return {
    status,
    headers,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

function catalogItem(code: string, withPackaging = true) {
  return {
    code,
    name: `药品${code}`,
    spec: '0.25g×24粒',
    dosage_form: '胶囊',
    unit: '粒',
    ...(withPackaging ? { packaging_code: `P-${code}` } : {}),
    tier: 'A',
    is_prescription: true,
    is_active: true,
    updated_at: UPDATED_SINCE,
  };
}

describe('药房出站适配层 · 目录与流水', () => {
  it('GET 目录使用规范路径、查询参数与 Bearer 头', async () => {
    const pages = [{ items: [catalogItem('YC001')] }, { items: [] }];
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => json(200, pages.shift()!));
    const client = new PharmacyClient({ config: CONFIG, fetch: fetchFn });

    const read = await client.readCatalog(UPDATED_SINCE);

    expect(fetchFn).toHaveBeenCalledTimes(2);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    const parsed = new URL(String(url));
    expect(parsed.pathname).toBe('/api/v1/drug-catalog');
    expect(parsed.searchParams.get('updated_since')).toBe(UPDATED_SINCE);
    expect(parsed.searchParams.get('page')).toBe('1');
    expect(parsed.searchParams.get('page_size')).toBe('200');
    expect(init?.method).toBe('GET');
    expect((init?.headers as Record<string, string>)['Authorization']).toBe('Bearer test-token');
    expect(read.items[0]?.code).toBe('YC001');
  });

  it('目录分页递增直到空页', async () => {
    const pages = [
      { items: [catalogItem('YC001'), catalogItem('YC002')] },
      { items: [catalogItem('YC003')] },
      { items: [] },
    ];
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => json(200, pages.shift()!));
    const client = new PharmacyClient({ config: CONFIG, fetch: fetchFn });

    const read = await client.readCatalog(UPDATED_SINCE);

    expect(read.items.map((item) => item.code)).toEqual(['YC001', 'YC002', 'YC003']);
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(fetchFn.mock.calls.map(([url]) => new URL(String(url)).searchParams.get('page'))).toEqual(['1', '2', '3']);
  });

  it('流水按 date 分页拉取到空页', async () => {
    const pages = [
      { items: [{ event_id: 'EV001', drug_code: 'YC001', action: 'dispensing', rule_id: 'R1', department: '门诊药房', occurred_at: '2026-11-25T08:00:00+08:00' }] },
      { items: [] },
    ];
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => json(200, pages.shift()!));
    const client = new PharmacyClient({ config: CONFIG, fetch: fetchFn });

    const read = await client.readDispenseEvents('2026-11-25');

    expect(read.items.map((event) => event.event_id)).toEqual(['EV001']);
    const parsed = new URL(String(fetchFn.mock.calls[0]?.[0]));
    expect(parsed.pathname).toBe('/api/v1/dispense-events');
    expect(parsed.searchParams.get('date')).toBe('2026-11-25');
    expect(parsed.searchParams.get('page')).toBe('1');
    expect(parsed.searchParams.has('page_size')).toBe(false);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('缺 packaging_code 的目录项被标记，拆零规则判为不可判定', async () => {
    const pages = [{ items: [catalogItem('YC001'), catalogItem('YC009', false)] }, { items: [] }];
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => json(200, pages.shift()!));
    const client = new PharmacyClient({ config: CONFIG, fetch: fetchFn });

    const read = await client.readCatalog(UPDATED_SINCE);

    expect(read.items[0]?.packaging_code_missing).toBe(false);
    expect(read.items[1]?.packaging_code_missing).toBe(true);
    expect(read.missingPackagingCodes).toEqual(['YC009']);
    expect(isSplittingIndeterminable('YC009', read)).toBe(true);
    expect(isSplittingIndeterminable('YC001', read)).toBe(false);
    expect(splittingIndeterminableCodes(read)).toEqual(['YC009']);
  });

  it.each([
    [401, 'E4001'],
    [403, 'E4001'],
    [404, 'E4002'],
    [503, 'E4003'],
  ])('%i 映射为 %s', async (status, code) => {
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => json(status, { message: 'failed' }));
    const client = new PharmacyClient({ config: CONFIG, fetch: fetchFn });

    await expect(client.readCatalog(UPDATED_SINCE)).rejects.toMatchObject({ code });
  });

  it('响应体解析失败抛 E4004，不静默跳过', async () => {
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => json(200, '{not-json'));
    const client = new PharmacyClient({ config: CONFIG, fetch: fetchFn });

    await expect(client.readCatalog(UPDATED_SINCE)).rejects.toMatchObject({ code: 'E4004' });
  });

  it('目录接口不可用发出降级信号且不返回结论', async () => {
    const onUnavailable = vi.fn();
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => json(502, { message: 'down' }));
    const client = new PharmacyClient({ config: CONFIG, fetch: fetchFn, onUnavailable });

    await expect(client.readCatalog(UPDATED_SINCE)).rejects.toMatchObject({ code: 'E4003' });
    expect(onUnavailable).toHaveBeenCalledTimes(1);
    expect(onUnavailable.mock.calls[0]?.[0]).toMatchObject({ scope: 'drug_catalog', code: 'E4003' });
  });

  it('替身仅由注入的 fetch 提供，产品代码不含硬编码域名', async () => {
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => json(200, { items: [] }));
    const client = new PharmacyClient({ config: CONFIG, fetch: fetchFn });
    await client.readDispenseEvents('2026-11-25');
    expect(String(fetchFn.mock.calls[0]?.[0])).toContain(CONFIG.baseUrl);
    expect(new AppError('E4003').code).toBe('E4003');
  });
});
