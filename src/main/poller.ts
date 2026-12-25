import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export interface PollerOptions {
  dir: string;
  intervalMs?: number;
  onNewFiles: (files: string[]) => void | Promise<void>;
  onAbort?: () => void;
}

export interface SnapshotEntry {
  name: string;
  mtimeMs: number;
  size: number;
}

function snapshot(dir: string): SnapshotEntry[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => /\.(yaml|yml|csv)$/i.test(name))
    .sort()
    .map((name) => {
      const stat = statSync(join(dir, name));
      return { name, mtimeMs: stat.mtimeMs, size: stat.size };
    });
}

/** rules-inbox/ 到达即触发扫描；支持中止（terminated 态）与单实例锁。 */
export function startPoller(options: PollerOptions) {
  let previous = snapshot(options.dir);
  let timer: ReturnType<typeof setInterval> | undefined;
  let aborted = false;

  async function tick(): Promise<string[]> {
    if (aborted) return [];
    const current = snapshot(options.dir);
    const known = new Map(previous.map((entry) => [entry.name, entry]));
    const changed = current.filter((entry) => {
      const old = known.get(entry.name);
      return !old || old.mtimeMs !== entry.mtimeMs || old.size !== entry.size;
    });
    previous = current;
    if (changed.length) await options.onNewFiles(changed.map((entry) => entry.name));
    return changed.map((entry) => entry.name);
  }

  function stop() {
    aborted = true;
    if (timer) clearInterval(timer);
    timer = undefined;
    options.onAbort?.();
  }

  mkdirSync(options.dir, { recursive: true });
  timer = setInterval(() => { void tick(); }, options.intervalMs ?? 1200);
  return { tick, stop, isRunning: () => !aborted };
}

export interface InstanceLock {
  acquired: boolean;
  release: () => void;
}

export function acquireSingleInstanceLock(lockFile: string, now = Date.now()): InstanceLock {
  mkdirSync(join(lockFile, '..'), { recursive: true });
  if (existsSync(lockFile)) {
    const age = now - statSync(lockFile).mtimeMs;
    if (age < 5 * 60 * 1000) return { acquired: false, release: () => undefined };
    rmSync(lockFile, { force: true }); // 异常退出残留：超过 5 分钟视为终止，可重跑
  }
  writeFileSync(lockFile, `${process.pid}`, 'utf8');
  return { acquired: true, release: () => rmSync(lockFile, { force: true }) };
}

export function isLockValid(lockFile: string): boolean {
  return existsSync(lockFile) && readFileSync(lockFile, 'utf8').trim().length > 0;
}
