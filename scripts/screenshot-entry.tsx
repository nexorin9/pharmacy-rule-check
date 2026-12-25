/** 截图专用入口：把真实扫描数据注入正式 App 组件，用 Chrome headless 渲染。 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import App, { type AppInitialData } from '../src/renderer/App.js';
import '../src/renderer/theme/tokens.css';
import '../src/renderer/app.css';

const params = new URLSearchParams(location.search);
const mode = params.get('mode') ?? 'full';
const narrow = params.get('narrow') === '1';
const data = (window as unknown as { __DATA__: AppInitialData }).__DATA__ ?? {};

let initial: AppInitialData = data;
if (mode === 'empty') {
  initial = { inboxPath: data.inboxPath, lastScan: data.lastScan };
} else if (mode === 'error') {
  initial = {
    ...data,
    error: {
      kind: 'catalog',
      code: 'E4003',
      message: '院内药品目录接口暂不可用，本次目录相关结论（C3 / C4）未产出，其余结论有效。',
      advice: '请信息科确认 /api/v1/drug-catalog 路径与凭据，稍后点击「重试」；运行状态保持 degraded。',
    },
  };
} else if (mode === 'loading') {
  initial = {
    ...data,
    loading: { phase: '正在重算命中集', ruleCount: 6, catalogCount: 20, progress: 64 },
  };
} else if (mode === 'logs') {
  initial = { ...data, toast: null };
}

const container = document.getElementById('root');
if (container) {
  createRoot(container).render(React.createElement(App, { initialData: initial, narrow }));
}
