import path from 'node:path';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';

export interface AppConfig {
  port: number;
  dataDir: string;
  dbPath: string;
  publicDir: string;
  geminiApiKey: string | null;
  geminiModel: string;
  appPassword: string | null;
  publicUrl: string | null;
  googleClientId: string | null;
  googleClientSecret: string | null;
}

export function loadConfig(): AppConfig {
  const dataDir = path.resolve(process.env.DATA_DIR || './data');
  const publicDir = path.resolve(process.env.PUBLIC_DIR || path.join(process.cwd(), 'public'));
  return {
    port: Number.parseInt(process.env.PORT || '8080', 10) || 8080,
    dataDir,
    dbPath: path.join(dataDir, 'solo-sprints.db'),
    publicDir,
    geminiApiKey: process.env.GEMINI_API_KEY?.trim() || null,
    geminiModel:
      process.env.GEMINI_MODEL?.trim().replace(/^models\//i, '') || DEFAULT_GEMINI_MODEL,
    appPassword: process.env.APP_PASSWORD?.trim() || null,
    publicUrl: process.env.PUBLIC_URL?.trim().replace(/\/+$/, '') || null,
    googleClientId: process.env.GOOGLE_CLIENT_ID?.trim() || null,
    googleClientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim() || null,
  };
}
