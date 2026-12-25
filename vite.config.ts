import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const fromRoot = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));

/**
 * 渲染进程构建配置（Electron 主进程与 CLI 走 tsc，渲染进程走 Vite）。
 * 引擎、适配层、状态库与 CLI 与 Electron 解耦，可在无头 Node 下测试。
 */
export default defineConfig({
  root: fromRoot('.'),
  base: './',
  plugins: [react()],
  build: {
    rollupOptions: { input: fromRoot('./src/renderer/index.html') },
    outDir: fromRoot('./dist/renderer'),
    emptyOutDir: true,
    sourcemap: true,
    target: 'chrome120',
  },
  server: {
    port: 5183,
    strictPort: true,
  },
  test: {
    environment: 'node',
    globals: true,
    // Windows 上多线程写同一 SSR 临时模块文件会偶发 EPERM，单 fork 顺序执行避免假失败。
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    environmentMatchGlobs: [['tests/renderer/**', 'jsdom']],
    testTimeout: 20000,
  },
});
