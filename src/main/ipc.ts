export interface IpcMainLike {
  handle(channel: string, handler: (...args: unknown[]) => unknown): void;
}

export interface IpcHandlers {
  scan: (payload: Record<string, unknown>) => unknown;
  publish: (payload: Record<string, unknown>) => unknown;
  replay: (payload: Record<string, unknown>) => unknown;
  doctor: (payload: Record<string, unknown>) => unknown;
  decision: (payload: Record<string, unknown>) => unknown;
}

export const IPC_CHANNELS = ['scan', 'publish', 'replay', 'doctor', 'decision'] as const;
export type IpcChannel = (typeof IPC_CHANNELS)[number];

/**
 * IPC 只转发到引擎与状态库，不含业务判定。
 * 通道契约：请求为单个 plain object，返回 Promise<unknown> 或 unknown。
 */
export function registerIpc(ipcMain: IpcMainLike, handlers: IpcHandlers): string[] {
  for (const channel of IPC_CHANNELS) {
    ipcMain.handle(channel, (...args: unknown[]) => {
      const payload = args[0];
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return Promise.reject(new Error(`${channel} 请求必须是对象`));
      }
      return handlers[channel](payload as Record<string, unknown>);
    });
  }
  return [...IPC_CHANNELS];
}
