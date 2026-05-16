export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

const PROXY_URL = process.env.CLAUDE_PROXY_URL ?? 'http://host.docker.internal:8801';
const PROXY_TOKEN = process.env.CLAUDE_PROXY_TOKEN ?? '';

export async function chat(opts: {
  system?: string;
  messages: ChatMessage[];
  model?: string;
}): Promise<{ content: string; durationMs: number }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (PROXY_TOKEN) headers['Authorization'] = `Bearer ${PROXY_TOKEN}`;
  const resp = await fetch(`${PROXY_URL}/chat`, {
    method: 'POST',
    headers,
    body: JSON.stringify(opts),
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`proxy ${resp.status}: ${text.slice(0, 200)}`);
  }
  return (await resp.json()) as { content: string; durationMs: number };
}

export async function proxyHealth(): Promise<boolean> {
  try {
    const resp = await fetch(`${PROXY_URL}/health`);
    return resp.ok;
  } catch {
    return false;
  }
}
