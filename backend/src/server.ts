import * as http from 'http';
import { createApp } from './app';
import { config } from './config';
import { closePool, db } from './db';
import { attachWebSocket } from './services/ws';

async function main() {
  try {
    const v = await db.query<any[]>('SELECT VERSION() AS v');
    // eslint-disable-next-line no-console
    console.log(`[api] connected to MySQL ${v[0].v}`);
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error(`[api] cannot reach MySQL at ${config.db.host}:${config.db.port} (${(e as Error).message}). Check .env.`);
    process.exit(1);
  }
  const server = http.createServer(createApp());
  attachWebSocket(server);
  server.listen(config.port, config.host, () => {
    // eslint-disable-next-line no-console
    console.log(`[api] CLIS API listening on http://${config.host}:${config.port}/api/v1`);
  });
  const stop = () => server.close(() => closePool().then(() => process.exit(0)));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main();
