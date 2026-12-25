import { describe, expect, it, vi } from 'vitest';
import { PharmacyClient, toBundlePayload } from '../../src/adapters/pharmacyClient.js';
import type { FetchResponseLike } from '../../src/adapters/http.js';
import type { RuleBundle } from '../../src/shared/types.js';

const CONFIG = { baseUrl: 'https://hospital.example.invalid', token: 'publish-token' };

function json(status: number, body: unknown, headers: Record<string, string> = {}): FetchResponseLike {
  return { status, headers, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
}

function bundle(version = 'v2'): RuleBundle {
  return {
    bundle_id: 'BUNDLE-1',
    rule_set_id: 'RULESET-1',
    version,
    generated_at: '2026-11-30T00:00:00Z',
    source_hash: 'sha-1',
    rules: [
      {
        rule_id: 'R1',
        scope: 'outpatient_pharmacy',
        action: 'dispensing',
        applies_to: ['YC001'],
        condition: { tier: 'A' },
        effect: { allow: true },
        basis: { source: '制度', clause: '第 3 条' },
        source_ref: { file: 'rules/2026-11.yaml', line: 12, quote: 'action: dispensing' },
      },
    ],
    catalog_refs: ['YC001'],
    bundle_sha256: 'sha256-bundle',
    idempotency_key: 'idem-key-1',
  };
}

describe('规则包下发与回执状态机', () => {
  it('POST 路径、Bearer、Idempotency-Key 与请求体字段', async () => {
    const receipt = { status: 'applied', version: 'v2', receipt_id: 'RCP-1' };
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => {
      if (_init?.method === 'POST') return json(202, { status: 'accepted', receipt_id: 'RCP-1' });
      return json(200, receipt);
    });
    const client = new PharmacyClient({ config: CONFIG, fetch: fetchFn });

    const original = bundle();
    const outcome = await client.publishBundle(original);

    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe(`${CONFIG.baseUrl}/api/v1/rule-bundles`);
    expect(init?.method).toBe('POST');
    const headers = init?.headers as Record<string, string>;
    expect(headers['Authorization']).toBe('Bearer publish-token');
    expect(headers['Idempotency-Key']).toBe('idem-key-1');
    const sent = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(sent).toMatchObject({ bundle_id: 'BUNDLE-1', rule_set_id: 'RULESET-1', version: 'v2', source_hash: 'sha-1' });
    expect(sent['catalog_refs']).toEqual(['YC001']);
    expect(sent['rules']).toHaveLength(1);
    expect(toBundlePayload(original)['bundle_sha256']).toBeUndefined();
    expect(outcome.status).toBe('applied');
    expect(outcome.version).toBe('v2');
    expect(outcome.receipt_id).toBe('RCP-1');
    expect(outcome.existing).toBe(false);
  });

  it('轮询 accepted 直到 applied', async () => {
    const states = [{ status: 'accepted' }, { status: 'applied', version: 'v2' }];
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return json(202, { status: 'accepted', receipt_id: 'RCP-2' });
      return json(200, states.shift() ?? { status: 'applied', version: 'v2' });
    });
    const sleeps: number[] = [];
    const client = new PharmacyClient({ config: CONFIG, fetch: fetchFn, sleep: async (ms) => { sleeps.push(ms); } });

    const outcome = await client.publishBundle(bundle());

    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(outcome.status).toBe('applied');
    expect(outcome.polls).toBe(2);
    expect(sleeps).toEqual([0]);
  });

  it('rejected 带原因，本地版本与包 sha 不被写成生效版本', async () => {
    const original = bundle('v3');
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return json(202, { status: 'accepted', receipt_id: 'RCP-3' });
      return json(200, { status: 'rejected', reason: '依据条款缺失' });
    });
    const client = new PharmacyClient({ config: CONFIG, fetch: fetchFn });

    const outcome = await client.publishBundle(original);

    expect(outcome.status).toBe('rejected');
    expect(outcome.reason).toBe('依据条款缺失');
    expect(outcome.version).toBeUndefined();
    expect(original.version).toBe('v3');
    expect(original.bundle_sha256).toBe('sha256-bundle');
  });

  it('409 幂等命中只查回执确认既有版本，不产生第二份生效版本', async () => {
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return json(409, { receipt_id: 'RCP-OLD' });
      return json(200, { status: 'applied', version: 'v1', bundle_id: 'BUNDLE-OLD' });
    });
    const client = new PharmacyClient({ config: CONFIG, fetch: fetchFn });

    const outcome = await client.publishBundle(bundle('v2'));

    expect(fetchFn.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
    expect(fetchFn.mock.calls[1]?.[0]).toBe(`${CONFIG.baseUrl}/api/v1/rule-bundles/RCP-OLD`);
    expect(outcome.existing).toBe(true);
    expect(outcome.status).toBe('applied');
    expect(outcome.version).toBe('v1');
  });

  it('回执未到 applied 前不是已生效事实', async () => {
    const fetchFn = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') return json(202, { status: 'accepted', receipt_id: 'RCP-4' });
      return json(200, { status: 'accepted' });
    });
    const client = new PharmacyClient({ config: CONFIG, fetch: fetchFn, maxPolls: 2 });

    const outcome = await client.publishBundle(bundle());

    expect(outcome.status).toBe('accepted');
    expect(outcome.version).toBeUndefined();
    expect(outcome.polls).toBe(2);
  });

  it('GET 回执 404 映射 E4002', async () => {
    const fetchFn = vi.fn(async (_url: string, _init?: RequestInit) => json(404, {}));
    const client = new PharmacyClient({ config: CONFIG, fetch: fetchFn });

    await expect(client.getReceipt('NOPE')).rejects.toMatchObject({ code: 'E4002' });
  });
});
