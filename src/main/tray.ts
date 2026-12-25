export interface MenuItem {
  label: string;
  click?: () => void;
  type?: string;
}

export interface TrayLike {
  setToolTip(text: string): void;
  displayBalloon?(options: { title: string; content: string }): void;
  setContextMenu(menu: unknown): void;
  destroy?(): void;
}

export interface TrayConstructor {
  new (iconPath: string): TrayLike;
}

export interface TrayDeps {
  Tray: TrayConstructor;
  Menu: { buildFromTemplate(template: MenuItem[]): unknown };
  iconPath?: string;
}

export interface TrayHandlers {
  onScan: () => void;
  onViewFindings: () => void;
  onPublish: () => void;
  onExit: () => void;
  flush?: () => void;
}

/** 托盘常驻：扫描 / 看结论 / 发布规则包 / 退出；气泡提示含冲突条数。 */
export function createTray(deps: TrayDeps, handlers: TrayHandlers): TrayLike {
  const tray = new deps.Tray(deps.iconPath ?? 'qrcode.jpg');
  const template = buildTrayTemplate(handlers);
  tray.setContextMenu(deps.Menu.buildFromTemplate(template));
  tray.setToolTip('门诊药房发药规则校验');
  return tray;
}

export function notifyConflictCount(tray: TrayLike, count: number): void {
  tray.displayBalloon?.({ title: '门诊药房发药规则校验', content: `新冲突 ${count} 条` });
}

export function buildTrayTemplate(handlers: TrayHandlers): MenuItem[] {
  return [
    { label: '扫描规则目录', click: handlers.onScan },
    { label: '查看结论', click: handlers.onViewFindings },
    { label: '发布规则包', click: handlers.onPublish },
    { label: '退出', type: 'normal', click: () => { handlers.flush?.(); handlers.onExit(); } },
  ];
}

export function trayMenuLabels(handlers: TrayHandlers): string[] {
  return buildTrayTemplate(handlers).map((item) => item.label);
}
