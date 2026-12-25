import { AppError } from './errors.js';

export interface PharmacyConfig {
  baseUrl: string;
  token: string;
}

export interface ModelConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  maxTokens: number;
  temperature: number;
}

export const MODEL_ENV_KEYS = ['MODEL_BASE_URL', 'MODEL_API_KEY', 'MODEL_NAME', 'MODEL_TIMEOUT_MS'] as const;
export const PHARMACY_ENV_KEYS = ['PHARMACY_BASE_URL', 'PHARMACY_API_TOKEN'] as const;

export function loadPharmacyConfig(env: NodeJS.ProcessEnv = process.env): PharmacyConfig {
  if (!env.PHARMACY_BASE_URL || !env.PHARMACY_API_TOKEN) throw new AppError('E4001');
  return { baseUrl: env.PHARMACY_BASE_URL.replace(/\/+$/, ''), token: env.PHARMACY_API_TOKEN };
}

export function loadModelConfig(env: NodeJS.ProcessEnv = process.env): ModelConfig {
  const missing = MODEL_ENV_KEYS.filter((key) => !env[key]);
  if (missing.length > 0) throw new AppError('E5001', `缺少 ${missing.join(', ')}`);
  const timeout = Number(env.MODEL_TIMEOUT_MS);
  if (!Number.isFinite(timeout) || timeout <= 0) throw new AppError('E5001', 'MODEL_TIMEOUT_MS 必须是正整数');
  return {
    baseUrl: (env.MODEL_BASE_URL ?? '').replace(/\/+$/, ''),
    apiKey: env.MODEL_API_KEY ?? '',
    model: env.MODEL_NAME ?? '',
    timeoutMs: timeout,
    maxTokens: Number(env.MODEL_MAX_TOKENS ?? 1024),
    temperature: Number(env.MODEL_TEMPERATURE ?? 0),
  };
}

/** 只用于 doctor 自检：不返回任何凭据值。 */
export function credentialStatus(env: NodeJS.ProcessEnv = process.env): Record<string, boolean> {
  return Object.fromEntries([...PHARMACY_ENV_KEYS, ...MODEL_ENV_KEYS].map((key) => [key, Boolean(env[key])]));
}
