import 'dotenv/config';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chatOnce, type ChatMessage } from './chat.ts';

const __filename = fileURLToPath(import.meta.url);
const PROJECT_ROOT = path.resolve(path.dirname(__filename), '..', '..');
const LOG_DIR = path.join(PROJECT_ROOT, 'runs', 'proxy');

const TOKEN = process.env.JOBSIMPLE_PROXY_TOKEN ?? '';
const PORT = Number(process.env.JOBSIMPLE_PROXY_PORT ?? 8801);
const HOST = process.env.JOBSIMPLE_PROXY_HOST ?? '127.0.0.1';

const app = new Hono();

app.get('/health', (c) => c.json({ ok: true, version: '0.1.0' }));

app.use('/chat', async (c, next) => {
  if (!TOKEN) return next();
  const auth = c.req.header('authorization');
  if (auth !== `Bearer ${TOKEN}`) {
    return c.json({ error: 'unauthorized' }, 401);
  }
  return next();
});

app.post('/chat', async (c) => {
  let body: { system?: string; messages?: ChatMessage[]; model?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'bad json' }, 400);
  }
  const messages = body.messages ?? [];
  if (messages.length === 0) {
    return c.json({ error: 'messages array required and non-empty' }, 400);
  }

  await fs.mkdir(LOG_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const logPath = path.join(LOG_DIR, `${stamp}.jsonl`);

  await fs.appendFile(
    logPath,
    JSON.stringify({ event: 'request', system: body.system?.slice(0, 200), messages, model: body.model }) +
      '\n',
  );

  try {
    const r = await chatOnce({ system: body.system, messages, model: body.model });
    await fs.appendFile(
      logPath,
      JSON.stringify({
        event: 'response',
        content: r.content.slice(0, 5000),
        durationMs: r.durationMs,
      }) + '\n',
    );
    return c.json({ content: r.content, durationMs: r.durationMs });
  } catch (e) {
    const msg = (e as Error).message;
    await fs.appendFile(logPath, JSON.stringify({ event: 'error', message: msg }) + '\n');
    return c.json({ error: msg }, 500);
  }
});

serve({ fetch: app.fetch, port: PORT, hostname: HOST }, (info) => {
  process.stderr.write(
    `[jobsimple proxy] listening on http://${info.address}:${info.port}\n` +
      `[jobsimple proxy] token required: ${TOKEN ? 'yes' : 'no (set JOBSIMPLE_PROXY_TOKEN)'}\n` +
      `[jobsimple proxy] log dir: ${LOG_DIR}\n`,
  );
});
