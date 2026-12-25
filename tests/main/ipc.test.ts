import { describe, expect, it, vi } from 'vitest';
import { IPC_CHANNELS, registerIpc } from '../../src/main/ipc.js';
import { IpcMainStub } from './electron-stub.js';

describe('IPC 五类通道契约', () => {
  it('通道齐全且只转发请求对象', async () => {
    const ipc = new IpcMainStub();
    const calls: string[] = [];
    const handlers = Object.fromEntries(IPC_CHANNELS.map((channel) => [
      channel, (payload: Record<string, unknown>) => { calls.push(channel); return { channel, payload }; },
    ])) as never;
    expect(registerIpc(ipc, handlers)).toEqual([...IPC_CHANNELS]);
    for (const channel of IPC_CHANNELS) {
      const result = await (ipc.handlers.get(channel)!)({ run_id: 'run-1' }) as { channel: string };
      expect(result.channel).toBe(channel);
    }
    expect(calls).toHaveLength(5);
  });
  it('错误路径：请求不是对象时拒绝', async () => {
    const ipc = new IpcMainStub();
    const handler = vi.fn();
    registerIpc(ipc, Object.fromEntries(IPC_CHANNELS.map((c) => [c, handler])) as never);
    await expect((ipc.handlers.get('scan')!)('bad')).rejects.toThrow('请求必须是对象');
    expect(handler).not.toHaveBeenCalled();
  });
});
