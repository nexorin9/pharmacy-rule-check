import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export interface BrowserWindowLike {
  loadFile(path: string): Promise<void> | void;
  setMinimumSize(width: number, height: number): void;
  show(): void;
  webContents: { send(channel: string, payload: unknown): void };
  destroy?: () => void;
}

export interface WindowConstructor {
  new (options: Record<string, unknown>): BrowserWindowLike;
}

export interface WindowDeps {
  BrowserWindow: WindowConstructor;
  rendererPath?: string;
}

export const WINDOW_WIDTH = 1440;
export const WINDOW_HEIGHT = 900;
export const MIN_WIDTH = 1024;
export const MIN_HEIGHT = 768;

export function rendererIndexPath(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, '..', '..', 'dist', 'renderer', 'index.html');
}

/** 窗口初始 1440×900；1280/768 两档断点由渲染层 CSS 承接。 */
export function createMainWindow(deps: WindowDeps): BrowserWindowLike {
  const window = new deps.BrowserWindow({
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    webPreferences: { preload: join(dirname(fileURLToPath(import.meta.url)), 'preload.cjs'), contextIsolation: true },
  });
  window.setMinimumSize(MIN_WIDTH, MIN_HEIGHT);
  void window.loadFile(deps.rendererPath ?? rendererIndexPath());
  window.show();
  return window;
}

/** 窄档切换逻辑：宽度 < 1024 时收起右栏，与渲染层 768 断点共同生效。 */
export function shouldCollapseDetail(width: number): boolean {
  return width <= 1024;
}
