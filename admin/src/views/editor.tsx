import type { FC } from 'hono/jsx';

export interface AiTurn {
  role: 'user' | 'assistant';
  content?: string;
  cleanedDraft?: string;
  questions?: string[];
  done?: boolean;
}

export const Editor: FC<{
  name: string;
  instruction: string;
  urlPatterns: string[];
  isNew: boolean;
  flash?: { kind: 'ok' | 'err'; text: string };
  history: AiTurn[];
}> = ({ name, instruction, urlPatterns, isNew, flash, history }) => (
  <>
    <div class="editor-pane">
      <h2>{isNew ? 'New page type' : name}</h2>
      {flash ? <div class={`flash ${flash.kind === 'err' ? 'err' : ''}`}>{flash.text}</div> : null}
      <form method="post" action={`/pt/${isNew ? 'new' : name}`}>
        {isNew ? (
          <>
            <label>Name (a-z 0-9 - _, 1-64 chars)</label>
            <input type="text" name="name" placeholder="e.g. job-listing-v2" required />
          </>
        ) : (
          <input type="hidden" name="name" value={name} />
        )}
        <label>URL patterns (one regex per line)</label>
        <textarea name="urlPatterns" rows={4}>{urlPatterns.join('\n')}</textarea>
        <p class="hint">Each line is a JavaScript regex string. Empty list means "fallback only via classifier".</p>
        <label>instruction.md</label>
        <textarea name="instruction" class="tall" id="instruction-textarea">{instruction}</textarea>
        <div class="row">
          <button class="primary" type="submit">Save</button>
          {!isNew ? (
            <button class="danger" type="submit" formaction={`/pt/${name}/delete`} formmethod="post">
              Delete page-type
            </button>
          ) : null}
          <a class="ghost" href="/" style="text-decoration:none; padding:8px 12px;">Cancel</a>
        </div>
      </form>
    </div>

    <aside class="ai-pane">
      <header>AI authoring helper</header>
      <div class="chat" id="ai-chat">
        {history.length === 0 ? (
          <div style="color:#888; font-size:13px; padding:8px;">
            Paste your raw instruction (or describe the page) and I'll clean it up and ask any clarifying questions.
          </div>
        ) : null}
        {history.map((t) => <Turn turn={t} />)}
      </div>
      <form
        class="composer"
        hx-post={`/pt/${isNew ? '__new__' : name}/ai/turn`}
        hx-target="#ai-chat"
        hx-swap="beforeend"
        hx-indicator="#ai-spinner"
        hx-on--after-request="this.message.value=''"
      >
        <textarea name="message" placeholder="paste draft or answer questions..." required></textarea>
        <button type="submit">Send <span class="spinner" id="ai-spinner">…</span></button>
      </form>
    </aside>
  </>
);

export const Turn: FC<{ turn: AiTurn }> = ({ turn }) => {
  if (turn.role === 'user') {
    return <div class="turn user">{turn.content}</div>;
  }
  return (
    <div class="turn assistant">
      {turn.cleanedDraft ? (
        <>
          <div><strong>Cleaned draft:</strong></div>
          <pre>{turn.cleanedDraft}</pre>
          <button
            type="button"
            class="apply-btn"
            onclick={`document.getElementById('instruction-textarea').value = ${JSON.stringify(turn.cleanedDraft)};`}
          >
            apply to editor →
          </button>
        </>
      ) : null}
      {turn.questions && turn.questions.length > 0 ? (
        <>
          <div style="margin-top:8px;"><strong>Questions:</strong></div>
          <ol class="questions">
            {turn.questions.map((q) => (
              <li>{q}</li>
            ))}
          </ol>
        </>
      ) : null}
      {turn.done ? (
        <div style="margin-top:8px; color:#080;">Looks ready — click "apply to editor" above, then Save.</div>
      ) : null}
      {!turn.cleanedDraft && !turn.questions ? <div>{turn.content}</div> : null}
    </div>
  );
};
