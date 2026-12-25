import { describe, expect, it } from 'vitest';
import { createMainWindow, MIN_HEIGHT, MIN_WIDTH, shouldCollapseDetail, WINDOW_HEIGHT, WINDOW_WIDTH } from '../../src/main/window.js';
import { BrowserWindowStub, resetStubs } from './electron-stub.js';

describe('窗口尺寸与窄档切换', () => {
  it('初始 1440×900，最小尺寸与窄档逻辑一致', () => {
    resetStubs();
    const window = createMainWindow({ BrowserWindow: BrowserWindowStub, rendererPath: 'dist/renderer/index.html' }) as BrowserWindowStub;
    expect(window.options.width).toBe(WINDOW_WIDTH);
    expect(window.options.height).toBe(WINDOW_HEIGHT);
    expect(window.options.minWidth).toBe(MIN_WIDTH);
    expect(window.options.minHeight).toBe(MIN_HEIGHT);
    expect(window.loaded).toBe('dist/renderer/index.html');
    expect(window.visible).toBe(true);
    expect(shouldCollapseDetail(768)).toBe(true);
    expect(shouldCollapseDetail(1280)).toBe(false);
  });
});
