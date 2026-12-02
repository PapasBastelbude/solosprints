import type { AppConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { openDatabase, type DbInstance } from '../src/db/database.js';

export function createTestContext(overrides: Partial<AppConfig> = {}): {
  db: DbInstance;
  config: AppConfig;
  app: ReturnType<typeof createApp>;
} {
  const db = openDatabase(':memory:');
  const config: AppConfig = {
    port: 0,
    dataDir: ':memory:',
    dbPath: ':memory:',
    publicDir: '/nonexistent-public-dir',
    geminiApiKey: null,
    geminiModel: 'gemini-3.8-flash',
    appPassword: null,
    publicUrl: 'http://localhost:8080',
    googleClientId: null,
    googleClientSecret: null,
    ...overrides,
  };
  const app = createApp(db, config);
  return { db, config, app };
}
