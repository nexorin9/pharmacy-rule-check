import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FetchLike } from '../../src/adapters/http.js';
import type { ActionContext } from '../../src/cli/actions.js';
import { runScan } from '../../src/cli/actions.js';
import { DecisionService } from '../../src/state/decisions.js';
import { Repository } from '../../src/state/repository.js';
import { FIXTURES } from '../helpers.js';

export interface E2eFixture {
  ctx: ActionContext;
  dir: string;
  repo: Repository;
  runId: string;
  cleanup: () => void;
  fetchStub: FetchLike & { calls: string[]; mode: 'applied' | 'rejected' | 'conflict' | 'unreachable' };
}

const catalogBody = readFileSync(join(FIXTURES, 'catalog.csv'), 'utf8');
const eventsBody = readFileSync(join(FIXTURES, 'dispense-events.csv'), 'utf8');

function csvToItems(csv: string): Record<string, unknown>[] {
  const [header, ...lines] = csv.trim().split('\n');
  const keys = header!.split(',');
  return lines.filter(Boolean).map((line) => Object.fromEntries(line.split(',').map((cell, i) => [keys[i], cell])));
}

export function makeFetchStub(mode: 'applied' | 'rejected' | 'conflict' | 'unreachable' = 'applied') {
  const calls: string[] = [];
  let publishCalls = 0;
  const stub = (async (input: string) => {
    calls.push(input);
    const url = String(input);
    if (mode === 'unreachable') return { status: 500, headers: new Headers(), text: async () => '{"message":"down"}' };
    if (url.includes('drug-catalog')) {
      const page = new URL(url).searchParams.get('page');
      return {
        status: 200, headers: new Headers(),
        text: async () => JSON.stringify({ items: page === '1' ? csvToItems(catalogBody) : [] }),
      };
    }
    if (url.includes('dispense-events')) {
      const page = new URL(url).searchParams.get('page');
      return {
        status: 200, headers: new Headers(),
        text: async () => JSON.stringify({ items: page === '1' ? csvToItems(eventsBody) : [] }),
      };
    }
    if (url.endsWith('/rule-bundles')) {
      publishCalls += 1;
      // 同一幂等键重复下发（含 replay）第二次命中 409，永不产生第二份生效版本。
      if (mode === 'conflict' || publishCalls > 1) {
        return {
          status: 409, headers: new Headers({ 'x-receipt-id': 'RCP-EXIST' }),
          text: async () => JSON.stringify({ status: 'accepted', receipt_id: 'RCP-EXIST' }),
        };
      }
      return {
        status: 202, headers: new Headers(),
        text: async () => JSON.stringify({ status: 'accepted', receipt_id: 'RCP-1' }),
      };
    }
    if (url.includes('/rule-bundles/')) {
      return {
        status: 200, headers: new Headers(),
        text: async () => JSON.stringify({
          status: mode === 'rejected' ? 'rejected' : 'applied',
          receipt_id: 'RCP-1', reason: mode === 'rejected' ? '依据条款不符' : undefined,
        }),
      };
    }
    return { status: 404, headers: new Headers(), text: async () => '{}' };
  }) as FetchLike & { calls: string[]; mode: typeof mode };
  stub.calls = calls;
  stub.mode = mode;
  return stub;
}

export function setupE2e(mode: Parameters<typeof makeFetchStub>[0] = 'applied'): E2eFixture {
  const dir = mkdtempSync(join(tmpdir(), 'prc-e2e-'));
  const repo = new Repository({ path: join(dir, 'state.db') });
  const fetchStub = makeFetchStub(mode);
  const ctx: ActionContext = {
    repo,
    cwd: FIXTURES,
    outDir: join(dir, 'out'),
    config: { baseUrl: 'https://hospital.example.invalid', token: 'TEST_TOKEN' },
    fetch: fetchStub,
    now: () => new Date('2026-11-30T12:00:00+08:00'),
  };
  const scan = runScan(ctx, {
    rules: 'rules', catalog: 'catalog.csv', events: 'dispense-events.csv',
    windowDays: 30, runId: `run-${mode}`,
  });
  const decisions = new DecisionService(repo);
  const target = scan.findings.find((f) => f.rule_id === 'R004-NONSTANDARD' && f.code === 'C5');
  if (target) decisions.adopt(scan.run_id, target, '门诊药房主管');
  return {
    ctx, dir, repo, runId: scan.run_id, fetchStub,
    cleanup: () => {
      repo.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
