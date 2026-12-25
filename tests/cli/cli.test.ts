import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execute } from '../../src/cli/index.js';
import { Repository } from '../../src/state/repository.js';
import { FIXTURES } from '../helpers.js';
import type { FetchLike } from '../../src/adapters/http.js';

const envBackup = { ...process.env };
afterEach(() => { process.env = { ...envBackup }; });

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'prc-cli-'));
  const repo = new Repository({ path: join(dir, 'state.db') });
  const ctx = { repo, cwd: FIXTURES, outDir: join(dir, 'out') };
  return { dir, repo, ctx, cleanup: () => { repo.close(); rmSync(dir, { recursive: true, force: true }); } };
}

describe('CLI 通道', () => {
  it('五个子命令与 parse 均可执行，退出码正确', async () => {
    const fx = setup();
    try {
      const parse = await execute(['parse', '--rules', 'rules', '--json'], fx.ctx);
      expect(parse.exitCode).toBe(0);
      expect((parse.json as { rules: unknown[] }).rules).toHaveLength(6);
      const scan = await execute(['scan', '--rules', 'rules', '--catalog', 'catalog.csv', '--events', 'dispense-events.csv', '--json'], fx.ctx);
      expect([0, 2]).toContain(scan.exitCode);
      expect(JSON.stringify(scan.json)).toContain('findings');
      const publish = await execute(['publish', '--run', 'not-exist'], fx.ctx);
      expect(publish.exitCode).toBe(1);
      const replay = await execute(['replay', '--idempotency-key', 'not-exist'], fx.ctx);
      expect(replay.exitCode).toBe(1);
      const exported = await execute(['export', '--rules', 'rules', '--json'], fx.ctx);
      expect(exported.exitCode).toBe(0);
      const paths = (exported.json as { paths: string[] }).paths;
      expect(paths.some((p) => p.endsWith('bundle.json'))).toBe(true);
      const doctor = await execute(['doctor', '--json'], fx.ctx);
      expect([1, 2, 0]).toContain(doctor.exitCode);
    } finally { fx.cleanup(); }
  });

  it('doctor 缺 PHARMACY_BASE_URL 返回 1，端点不可达返回 2', async () => {
    const fx = setup();
    try {
      delete process.env.PHARMACY_BASE_URL;
      expect((await execute(['doctor', '--json'], fx.ctx)).exitCode).toBe(1);
      process.env.PHARMACY_BASE_URL = 'https://hospital.example.invalid';
      process.env.PHARMACY_API_TOKEN = 'TEST';
      process.env.MODEL_BASE_URL = 'https://model.example.invalid';
      process.env.MODEL_API_KEY = 'TEST';
      process.env.MODEL_NAME = 'demo-model';
      process.env.MODEL_TIMEOUT_MS = '1000';
      const unreachableFetch = (async () => ({ status: 503, headers: new Headers(), text: async () => '{}' })) as FetchLike;
      expect((await execute(['doctor', '--json'], { ...fx.ctx, fetch: unreachableFetch })).exitCode).toBe(2);
    } finally { fx.cleanup(); }
  });

  it('export 产出文件 schema 与下发请求体一致', async () => {
    const fx = setup();
    try {
      const result = await execute(['export', '--rules', 'rules', '--json'], fx.ctx);
      const paths = (result.json as { paths: string[] }).paths;
      const bundle = JSON.parse(readFileSync(paths.find((p) => p.endsWith('bundle.json'))!, 'utf8'));
      expect(bundle).toHaveProperty('bundle_sha256');
      expect(bundle).toHaveProperty('idempotency_key');
      expect(bundle).toHaveProperty('catalog_refs');
    } finally { fx.cleanup(); }
  });
});
