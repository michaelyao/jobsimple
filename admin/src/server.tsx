import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Layout } from './views/layout.tsx';
import { Home } from './views/home.tsx';
import { Editor, Turn, type AiTurn } from './views/editor.tsx';
import * as pt from './lib/pageTypes.ts';
import { chat, proxyHealth } from './lib/proxy.ts';
import { AI_SYSTEM_PROMPT } from './lib/aiPrompt.ts';

const __filename = fileURLToPath(import.meta.url);
const SRC_DIR = path.dirname(__filename);

const app = new Hono();

// in-memory chat history per page-type key (`__new__` for unsaved drafts)
const histories = new Map<string, AiTurn[]>();
function getHistory(key: string): AiTurn[] {
  let h = histories.get(key);
  if (!h) {
    h = [];
    histories.set(key, h);
  }
  return h;
}

app.use('/static/*', serveStatic({ root: path.relative(process.cwd(), SRC_DIR) }));

app.get('/', async (c) => {
  const names = await pt.listNames();
  const proxyOk = await proxyHealth();
  return c.html(
    '<!DOCTYPE html>' +
      (
        <Layout pageTypes={names} proxyOk={proxyOk}>
          <Home pageTypes={names} />
        </Layout>
      ).toString(),
  );
});

app.get('/pt/new', async (c) => {
  const names = await pt.listNames();
  const proxyOk = await proxyHealth();
  const history = getHistory('__new__');
  return c.html(
    '<!DOCTYPE html>' +
      (
        <Layout pageTypes={names} proxyOk={proxyOk} title="new">
          <Editor name="" instruction="" urlPatterns={[]} isNew={true} history={history} />
        </Layout>
      ).toString(),
  );
});

app.get('/pt/:name', async (c) => {
  const name = c.req.param('name');
  if (!(await pt.exists(name))) {
    return c.redirect('/pt/new');
  }
  const file = await pt.load(name);
  const names = await pt.listNames();
  const proxyOk = await proxyHealth();
  const history = getHistory(name);
  return c.html(
    '<!DOCTYPE html>' +
      (
        <Layout pageTypes={names} proxyOk={proxyOk} title={name} active={name}>
          <Editor
            name={name}
            instruction={file.instruction}
            urlPatterns={file.urlPatterns}
            isNew={false}
            history={history}
          />
        </Layout>
      ).toString(),
  );
});

app.post('/pt/new', async (c) => {
  const form = await c.req.parseBody();
  const name = String(form['name'] ?? '').trim();
  const instruction = String(form['instruction'] ?? '');
  const urlPatterns = String(form['urlPatterns'] ?? '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  try {
    if (!name) throw new Error('name is required');
    if (await pt.exists(name)) throw new Error(`${name} already exists`);
    await pt.save({ name, instruction, urlPatterns });
    // copy new-draft history to the named history
    const draft = histories.get('__new__');
    if (draft && draft.length > 0) {
      histories.set(name, draft);
      histories.delete('__new__');
    }
    return c.redirect(`/pt/${name}`);
  } catch (e) {
    const names = await pt.listNames();
    const proxyOk = await proxyHealth();
    return c.html(
      '<!DOCTYPE html>' +
        (
          <Layout pageTypes={names} proxyOk={proxyOk} title="new">
            <Editor
              name={name}
              instruction={instruction}
              urlPatterns={urlPatterns}
              isNew={true}
              history={getHistory('__new__')}
              flash={{ kind: 'err', text: (e as Error).message }}
            />
          </Layout>
        ).toString(),
      400,
    );
  }
});

app.post('/pt/:name', async (c) => {
  const name = c.req.param('name');
  const form = await c.req.parseBody();
  const instruction = String(form['instruction'] ?? '');
  const urlPatterns = String(form['urlPatterns'] ?? '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  try {
    await pt.save({ name, instruction, urlPatterns });
    const file = await pt.load(name);
    const names = await pt.listNames();
    const proxyOk = await proxyHealth();
    return c.html(
      '<!DOCTYPE html>' +
        (
          <Layout pageTypes={names} proxyOk={proxyOk} title={name} active={name}>
            <Editor
              name={name}
              instruction={file.instruction}
              urlPatterns={file.urlPatterns}
              isNew={false}
              history={getHistory(name)}
              flash={{ kind: 'ok', text: `Saved ${name}.` }}
            />
          </Layout>
        ).toString(),
    );
  } catch (e) {
    const names = await pt.listNames();
    const proxyOk = await proxyHealth();
    return c.html(
      '<!DOCTYPE html>' +
        (
          <Layout pageTypes={names} proxyOk={proxyOk} title={name} active={name}>
            <Editor
              name={name}
              instruction={instruction}
              urlPatterns={urlPatterns}
              isNew={false}
              history={getHistory(name)}
              flash={{ kind: 'err', text: (e as Error).message }}
            />
          </Layout>
        ).toString(),
      400,
    );
  }
});

app.post('/pt/:name/delete', async (c) => {
  const name = c.req.param('name');
  await pt.remove(name);
  histories.delete(name);
  return c.redirect('/');
});

app.post('/pt/:name/ai/turn', async (c) => {
  const key = c.req.param('name'); // may be __new__ for unsaved drafts
  const form = await c.req.parseBody();
  const message = String(form['message'] ?? '').trim();
  if (!message) {
    return c.html('<div class="turn assistant" style="color:#a00">(empty message)</div>');
  }
  const history = getHistory(key);
  history.push({ role: 'user', content: message });

  // Build chat with the running draft so far in the system prompt context
  const lastAssistant = [...history].reverse().find((t) => t.role === 'assistant');
  const draftContext = lastAssistant?.cleanedDraft
    ? `\n\nCurrent running draft so far:\n\`\`\`\n${lastAssistant.cleanedDraft}\n\`\`\`\n`
    : '';

  const messages = history.map((t) => ({
    role: t.role,
    content: t.role === 'user' ? t.content ?? '' : t.cleanedDraft ? JSON.stringify({ cleaned_draft: t.cleanedDraft, questions: t.questions ?? [], done: !!t.done }) : t.content ?? '',
  }));

  let parsed: { cleaned_draft?: string; questions?: string[]; done?: boolean } | null = null;
  let raw = '';
  let errMessage: string | null = null;
  try {
    const r = await chat({
      system: AI_SYSTEM_PROMPT + draftContext,
      messages,
    });
    raw = r.content;
    parsed = tryParseJson(raw);
  } catch (e) {
    errMessage = (e as Error).message;
  }

  const userTurnHtml = (<Turn turn={{ role: 'user', content: message }} />).toString();

  if (errMessage) {
    const assistantTurnHtml = (
      <Turn turn={{ role: 'assistant', content: `proxy error: ${errMessage}` }} />
    ).toString();
    history.push({ role: 'assistant', content: `proxy error: ${errMessage}` });
    return c.html(userTurnHtml + assistantTurnHtml);
  }

  if (!parsed || typeof parsed.cleaned_draft !== 'string') {
    const turn: AiTurn = { role: 'assistant', content: `model returned non-JSON:\n${raw.slice(0, 1000)}` };
    history.push(turn);
    return c.html(userTurnHtml + (<Turn turn={turn} />).toString());
  }

  const assistantTurn: AiTurn = {
    role: 'assistant',
    cleanedDraft: parsed.cleaned_draft,
    questions: parsed.questions ?? [],
    done: !!parsed.done,
  };
  history.push(assistantTurn);

  return c.html(userTurnHtml + (<Turn turn={assistantTurn} />).toString());
});

function tryParseJson(s: string): any {
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      /* fall through */
    }
  }
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch {
    return null;
  }
}

const PORT = Number(process.env.PORT ?? 7777);
const HOST = process.env.HOST ?? '0.0.0.0';
serve({ fetch: app.fetch, port: PORT, hostname: HOST }, (info) => {
  process.stderr.write(`[jobsimple admin] listening on http://${info.address}:${info.port}\n`);
  process.stderr.write(`[jobsimple admin] page-types dir: ${pt.rootDir()}\n`);
  process.stderr.write(
    `[jobsimple admin] claude proxy: ${process.env.CLAUDE_PROXY_URL ?? 'http://host.docker.internal:8801'}\n`,
  );
});
