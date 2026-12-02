import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { openDatabase } from './db/database.js';

const config = loadConfig();
const db = openDatabase(config.dbPath);
const app = createApp(db, config);

const server = app.listen(config.port, '0.0.0.0', () => {
  console.log(`[solo-sprints] Listening on http://0.0.0.0:${config.port}`);
  console.log(`[solo-sprints] SQLite DB at ${config.dbPath}`);
});

function shutdown(signal: string): void {
  console.log(`[solo-sprints] Received ${signal}, shutting down...`);
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
