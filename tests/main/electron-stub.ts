import type { BrowserWindowLike, IpcMainLike, TrayLike } from '../../src/main/index-types.js';

export class BrowserWindowStub implements BrowserWindowLike {
  static instances: BrowserWindowStub[] = [];
  options: Record<string, unknown>;
  loaded?: string;
  visible = false;
  webContents = { send: (_channel: string, _payload: unknown) => undefined };
  constructor(options: Record<string, unknown>) {
    this.options = options;
    BrowserWindowStub.instances.push(this);
  }
  loadFile(path: string) { this.loaded = path; }
  setMinimumSize() { return undefined; }
  show() { this.visible = true; }
  destroy() { return undefined; }
}

export class TrayStub implements TrayLike {
  tooltip = '';
  balloons: Array<{ title: string; content: string }> = [];
  menu: unknown;
  constructor(public icon: string) {}
  setToolTip(text: string) { this.tooltip = text; }
  displayBalloon(options: { title: string; content: string }) { this.balloons.push(options); }
  setContextMenu(menu: unknown) { this.menu = menu; }
}

export const MenuStub = {
  buildFromTemplate(template: unknown) { return template; },
};

export class IpcMainStub implements IpcMainLike {
  handlers = new Map<string, (...args: unknown[]) => unknown>();
  handle(channel: string, handler: (...args: unknown[]) => unknown) { this.handlers.set(channel, handler); }
}

export function resetStubs() {
  BrowserWindowStub.instances = [];
}
