import { join } from 'node:path';
import { createLogger } from '../shared/logger.js';
import { execute } from '../cli/index.js';
import { Repository } from '../state/repository.js';
import { createMainWindow } from './window.js';
import { createTray, notifyConflictCount } from './tray.js';
import { registerIpc } from './ipc.js';
import { acquireSingleInstanceLock, startPoller } from './poller.js';

const logger = createLogger({ runId: 'main' });

/** Electron 主进程入口：托盘常驻 + 单实例 + rules-inbox 轮询 + 五类 IPC。 */
export async function bootstrap(electron: typeof import('electron'), cwd = process.cwd()): Promise<void> {
  const lock = join(cwd, 'data', 'instance.lock');
  const instance = acquireSingleInstanceLock(lock);
  if (!instance.acquired) {
    logger.warn('instance.locked', { detail: '已有实例在运行' });
    electron.app.quit();
    return;
  }

  const repo = new Repository({ path: join(cwd, 'data', 'pharmacy-rule-check.db') });
  const inboxDir = join(cwd, 'rules-inbox');
  const outDir = join(cwd, 'out');

  await electron.app.whenReady();
  const window = createMainWindow({ BrowserWindow: electron.BrowserWindow as never });
  const tray = createTray(
    { Tray: electron.Tray as never, Menu: electron.Menu as never },
    {
      onScan: () => { void triggerScan(); },
      onViewFindings: () => { window.show(); },
      onPublish: () => { void execute(['publish', '--run', latestRun()], { repo, cwd, outDir }); },
      onExit: () => electron.app.quit(),
      flush: () => repo.close(),
    },
  );

  let lastConflictCount = 0;
  function latestRun(): string {
    return repo.listAudit().at(-1)?.run_id ?? '';
  }
  async function triggerScan(): Promise<void> {
    const result = await execute(['scan', '--rules', inboxDir, '--catalog', join(cwd, 'tests/fixtures/catalog.csv'), '--json'], { repo, cwd, outDir });
    const payload = result.json as { findings?: unknown[] } | undefined;
    lastConflictCount = payload?.findings?.length ?? 0;
    notifyConflictCount(tray, lastConflictCount);
    window.webContents.send('findings.updated', { count: lastConflictCount });
  }

  registerIpc(electron.ipcMain, {
    scan: (payload) => execute(['scan', ...cliFlags(payload)], { repo, cwd, outDir }),
    publish: (payload) => execute(['publish', ...cliFlags(payload)], { repo, cwd, outDir }),
    replay: (payload) => execute(['replay', ...cliFlags(payload)], { repo, cwd, outDir }),
    doctor: (payload) => execute(['doctor', ...cliFlags(payload)], { repo, cwd, outDir }),
    decision: (payload) => execute(['decide', ...cliFlags(payload)], { repo, cwd, outDir }),
  });

  const poller = startPoller({
    dir: inboxDir,
    onNewFiles: () => triggerScan(),
    onAbort: () => logger.info('poller.terminated', { count: lastConflictCount }),
  });

  electron.app.on('before-quit', () => {
    poller.stop();
    instance.release();
    repo.close();
    logger.info('app.flush', { detail: '未写入内容已 flush' });
  });
  electron.app.on('window-all-closed', () => {
    // 托盘常驻：关闭窗口不退出应用。
    logger.info('window.closed', { detail: '托盘常驻' });
  });
  logger.info('app.ready', { detail: '托盘与轮询已启动' });
}

function cliFlags(payload: Record<string, unknown>): string[] {
  return Object.entries(payload).flatMap(([key, value]) => {
    if (typeof value === 'boolean') return value ? [`--${key}`] : [];
    return [`--${key}`, String(value)];
  });
}

if (process.env.PRC_ELECTRON_MAIN === '1') {
  const electron = await import('electron');
  await bootstrap(electron, process.cwd());
}
