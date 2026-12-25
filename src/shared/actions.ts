import { AppError } from './errors.js';

/** 本地动作白名单：白名单外的能力一律不提供。 */
export const ALLOWED_ACTIONS = ['scan', 'view_logs', 'publish', 'terminate'] as const;
export type AllowedAction = (typeof ALLOWED_ACTIONS)[number];

export function isAllowedAction(name: string): name is AllowedAction {
  return (ALLOWED_ACTIONS as readonly string[]).includes(name);
}

export function executeAction<T>(name: string, handler: () => T): T {
  if (!isAllowedAction(name)) throw new AppError('E7001', `动作 ${name} 未登记`);
  return handler();
}
