import { spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as readline from 'node:readline';
import type { BrowserSession } from '../mcp/session.ts';

export interface RunOptions {
  url: string;
  systemPrompt: string;
  userMessage: string;
  mcpEndpoint: { url: string; token: string };
  runDir: string;
  budget: { maxToolCalls: number; maxSeconds: number };
  model?: string;
  session: BrowserSession;
}

export interface RunResult {
  status: 'ok' | 'no_submit' | 'budget_exceeded' | 'crashed' | 'timeout';
  submittedData: unknown;
  toolCalls: number;
  modelMessages: number;
  elapsedMs: number;
  exitCode: number | null;
  stderr: string;
}

interface ParsedEvent {
  type?: string;
  subtype?: string;
  message?: unknown;
  [k: string]: unknown;
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

// Render a one-line summary of a tool call's input so the terminal user can
// follow what the agent is doing without reading raw JSON.
function summarizeToolInput(name: string, input: unknown): string {
  if (!input || typeof input !== 'object') return '';
  const i = input as Record<string, unknown>;
  const s = (k: string) => (typeof i[k] === 'string' ? (i[k] as string) : '');
  switch (name) {
    case 'snapshot':
    case 'screenshot':
      return '';
    case 'click':
      return ` ${s('ref')}`;
    case 'click_text':
      return ` "${truncate(s('text'), 60)}"${i.near ? ` near "${truncate(s('near'), 30)}"` : ''}`;
    case 'type':
      return ` ${s('ref')} ← "${truncate(s('text'), 60)}"`;
    case 'upload':
      return ` ${s('ref')} ← ${path.basename(s('file'))}`;
    case 'press_key':
      return ` ${s('key')}`;
    case 'scroll':
      return ` ${s('direction')}${i.amount ? ` x${i.amount}` : ''}`;
    case 'wait':
      return i.selector ? ` selector="${s('selector')}"` : ` ${(i.ms as number) ?? 1000}ms`;
    case 'extract_text':
      return i.ref ? ` ${s('ref')}` : ' (whole page)';
    case 'archive_page': {
      const parts = [`notebook=${s('notebook') || 'articles'}`];
      if (i.company) parts.push(`company="${truncate(s('company'), 30)}"`);
      if (i.jobTitle) parts.push(`title="${truncate(s('jobTitle'), 40)}"`);
      return ' ' + parts.join(' ');
    }
    case 'ask_human':
      return ` "${truncate(s('question'), 80)}"`;
    case 'navigate':
      return ` ${truncate(s('url'), 80)}`;
    case 'submit': {
      try {
        return ` ${truncate(JSON.stringify(i.data ?? i), 100)}`;
      } catch {
        return '';
      }
    }
    default:
      return ` ${truncate(JSON.stringify(i), 60)}`;
  }
}

export async function runOneUrl(opts: RunOptions): Promise<RunResult> {
  await fs.mkdir(opts.runDir, { recursive: true });

  const promptPath = path.join(opts.runDir, 'system-prompt.md');
  const mcpConfigPath = path.join(opts.runDir, 'mcp-config.json');
  const stdoutLogPath = path.join(opts.runDir, 'stdout.jsonl');
  const stderrLogPath = path.join(opts.runDir, 'stderr.log');

  await fs.writeFile(promptPath, opts.systemPrompt);
  await fs.writeFile(
    mcpConfigPath,
    JSON.stringify(
      {
        mcpServers: {
          jobsimple: {
            type: 'http',
            url: opts.mcpEndpoint.url,
            headers: { Authorization: `Bearer ${opts.mcpEndpoint.token}` },
          },
        },
      },
      null,
      2,
    ),
  );

  const args = [
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--include-partial-messages',
    '--verbose',
    '--no-session-persistence',
    '--mcp-config', mcpConfigPath,
    '--strict-mcp-config',
    '--tools', '',
    '--allowedTools',
    'mcp__jobsimple__snapshot,mcp__jobsimple__screenshot,mcp__jobsimple__click,mcp__jobsimple__type,mcp__jobsimple__press_key,mcp__jobsimple__scroll,mcp__jobsimple__wait,mcp__jobsimple__extract_text,mcp__jobsimple__navigate,mcp__jobsimple__submit',
    '--system-prompt', opts.systemPrompt,
    ...(process.env.JOBSIMPLE_CLAUDE_DEBUG ? ['--debug', 'mcp'] : []),
    ...(opts.model ? ['--model', opts.model] : []),
  ];

  const startedAt = Date.now();
  const stdoutStream = await fs.open(stdoutLogPath, 'w');
  const stderrStream = await fs.open(stderrLogPath, 'w');
  let stderrAcc = '';

  const child: ChildProcess = spawn('claude', args, {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: process.env,
  });

  child.stderr?.on('data', (chunk: Buffer) => {
    stderrAcc += chunk.toString('utf8');
    stderrStream.write(chunk);
  });

  const userMsg =
    JSON.stringify({
      type: 'user',
      message: { role: 'user', content: opts.userMessage },
    }) + '\n';
  child.stdin?.write(userMsg);
  child.stdin?.end();

  let modelMessages = 0;
  let resultSeen = false;
  let exitCode: number | null = null;

  const rl = readline.createInterface({ input: child.stdout!, crlfDelay: Infinity });
  const lineHandler = (line: string) => {
    if (!line.trim()) return;
    stdoutStream.write(line + '\n');
    let evt: ParsedEvent | null = null;
    try {
      evt = JSON.parse(line) as ParsedEvent;
    } catch {
      return;
    }
    if (evt.type === 'assistant') {
      modelMessages++;
      // Stream tool calls to stderr so the human watching the terminal can
      // follow what the agent is doing in real time.
      const msg = evt.message as { content?: Array<Record<string, unknown>> } | undefined;
      if (msg?.content && Array.isArray(msg.content)) {
        for (const block of msg.content) {
          if (block.type === 'tool_use') {
            const name = String(block.name ?? '').replace(/^mcp__jobsimple__/, '') || '?';
            process.stderr.write(`  → ${name}${summarizeToolInput(name, block.input)}\n`);
          }
        }
      }
    }
    if (evt.type === 'result') resultSeen = true;
  };
  rl.on('line', lineHandler);

  const submitWatch = opts.session.whenSubmitted();
  const exitWatch = new Promise<void>((resolve) => {
    child.on('exit', (code) => {
      exitCode = code;
      resolve();
    });
  });
  // Time-budget that pauses while the agent is blocked on ask_human (i.e.
  // waiting on human input). Without this, slow human responses eat the
  // agent's run budget and the run times out mid-question.
  const timeout = (async (): Promise<'timeout'> => {
    let agentActiveMs = 0;
    let last = Date.now();
    while (true) {
      const now = Date.now();
      if (!opts.session.askInFlight) agentActiveMs += now - last;
      last = now;
      if (agentActiveMs >= opts.budget.maxSeconds * 1000) return 'timeout';
      await new Promise((r) => setTimeout(r, 500));
    }
  })();

  const budgetCheck = (async () => {
    while (true) {
      if (opts.session.toolCallCount >= opts.budget.maxToolCalls) return 'budget' as const;
      if (opts.session.submitted) return 'submitted' as const;
      if (exitCode !== null) return 'exit' as const;
      await new Promise((r) => setTimeout(r, 250));
    }
  })();

  const race = await Promise.race([
    submitWatch.then(() => 'submitted' as const),
    exitWatch.then(() => 'exit' as const),
    timeout,
    budgetCheck,
  ]);

  let status: RunResult['status'];
  if (race === 'submitted') {
    status = 'ok';
    // give claude up to 3s to wrap up its final assistant message
    await Promise.race([
      exitWatch,
      new Promise<void>((r) => setTimeout(r, 3_000)),
    ]);
  } else if (race === 'timeout') {
    status = 'timeout';
  } else if (race === 'budget') {
    status = 'budget_exceeded';
  } else if (race === 'exit') {
    status = opts.session.submitted ? 'ok' : 'no_submit';
  } else {
    status = 'crashed';
  }

  // make sure child is gone
  if (exitCode === null) {
    child.kill('SIGTERM');
    await Promise.race([exitWatch, new Promise<void>((r) => setTimeout(r, 2_000))]);
    if (exitCode === null) child.kill('SIGKILL');
  }

  rl.close();
  await stdoutStream.close();
  await stderrStream.close();

  return {
    status,
    submittedData: opts.session.submitted?.data ?? null,
    toolCalls: opts.session.toolCallCount,
    modelMessages,
    elapsedMs: Date.now() - startedAt,
    exitCode,
    stderr: stderrAcc.slice(-2000),
  };
}
