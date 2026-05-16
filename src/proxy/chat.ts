import { spawn } from 'node:child_process';

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface ChatOptions {
  system?: string;
  messages: ChatMessage[];
  model?: string;
  responseFormat?: 'text' | 'json';
}

export interface ChatResult {
  content: string;
  durationMs: number;
  exitCode: number | null;
  stderr: string;
}

/**
 * Run a one-shot claude -p chat turn. We feed the user/assistant
 * history as a single user-message payload (the proxy is stateless;
 * each /chat call passes the whole conversation each time). No MCP
 * tools attached.
 */
export async function chatOnce(opts: ChatOptions): Promise<ChatResult> {
  const args = [
    '-p',
    '--output-format', 'json',
    '--no-session-persistence',
    '--tools', '',
  ];
  if (opts.system) {
    args.push('--system-prompt', opts.system);
  }
  if (opts.model) {
    args.push('--model', opts.model);
  }
  // The whole conversation is passed as one prompt with role markers.
  const lastUser = opts.messages[opts.messages.length - 1];
  if (!lastUser || lastUser.role !== 'user') {
    throw new Error('chat: last message must be from user');
  }
  const prior = opts.messages.slice(0, -1);
  const priorBlock =
    prior.length === 0
      ? ''
      : prior
          .map((m) =>
            m.role === 'user' ? `User said:\n${m.content}` : `You replied:\n${m.content}`,
          )
          .join('\n\n---\n\n') + '\n\n---\n\n';
  const prompt = `${priorBlock}User now says:\n${lastUser.content}`;
  args.push(prompt);

  const startedAt = Date.now();
  return new Promise<ChatResult>((resolve, reject) => {
    const child = spawn('claude', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdoutBuf = '';
    let stderrBuf = '';
    child.stdout.on('data', (b: Buffer) => (stdoutBuf += b.toString('utf8')));
    child.stderr.on('data', (b: Buffer) => (stderrBuf += b.toString('utf8')));
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code !== 0) {
        reject(
          new Error(
            `claude exited ${code}: ${stderrBuf.slice(-400) || stdoutBuf.slice(-400)}`,
          ),
        );
        return;
      }
      try {
        const envelope = JSON.parse(stdoutBuf);
        const text: string =
          (typeof envelope.result === 'string' && envelope.result) ||
          (typeof envelope.text === 'string' && envelope.text) ||
          stdoutBuf;
        resolve({
          content: text,
          durationMs: Date.now() - startedAt,
          exitCode: code,
          stderr: stderrBuf.slice(-800),
        });
      } catch (e) {
        reject(new Error(`parse failed: ${(e as Error).message}; raw: ${stdoutBuf.slice(0, 400)}`));
      }
    });
  });
}

/** Helper: extract the largest JSON object from a model response. */
export function extractJsonBlock(text: string): unknown | null {
  // Try fenced code block first
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      /* fall through */
    }
  }
  // Try the largest balanced { ... }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}
