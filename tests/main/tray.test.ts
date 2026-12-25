import { describe, expect, it, vi } from 'vitest';
import { buildTrayTemplate, createTray, notifyConflictCount, trayMenuLabels } from '../../src/main/tray.js';
import { MenuStub, TrayStub } from './electron-stub.js';

describe('托盘常驻', () => {
  it('菜单项齐全且可点击触发', () => {
    const onScan = vi.fn();
    const onViewFindings = vi.fn();
    const onPublish = vi.fn();
    const onExit = vi.fn();
    const handlers = { onScan, onViewFindings, onPublish, onExit };
    expect(trayMenuLabels(handlers)).toEqual(['扫描规则目录', '查看结论', '发布规则包', '退出']);
    for (const item of buildTrayTemplate(handlers)) item.click?.();
    expect(onScan).toHaveBeenCalled();
    expect(onViewFindings).toHaveBeenCalled();
    expect(onPublish).toHaveBeenCalled();
    expect(onExit).toHaveBeenCalled();
  });
  it('气泡提示含冲突条数，退出前 flush', () => {
    const tray = createTray({ Tray: TrayStub, Menu: MenuStub }, {
      onScan: () => undefined, onViewFindings: () => undefined, onPublish: () => undefined,
      onExit: () => undefined, flush: () => undefined,
    }) as TrayStub;
    notifyConflictCount(tray, 7);
    expect(tray.balloons[0]?.content).toContain('新冲突 7 条');
    const flush = vi.fn();
    const template = buildTrayTemplate({
      onScan: () => undefined, onViewFindings: () => undefined, onPublish: () => undefined,
      onExit: () => undefined, flush,
    });
    template[3]!.click?.();
    expect(flush).toHaveBeenCalled();
  });
});
