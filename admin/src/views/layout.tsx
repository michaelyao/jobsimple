import type { FC } from 'hono/jsx';

export const Layout: FC<{ children: any; title?: string; pageTypes: string[]; active?: string; proxyOk: boolean }> = ({
  children,
  title,
  pageTypes,
  active,
  proxyOk,
}) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{title ? `${title} — jobsimple admin` : 'jobsimple admin'}</title>
      <link rel="stylesheet" href="/static/app.css" />
      <script src="/static/htmx.min.js"></script>
    </head>
    <body>
      <header>
        <h1>jobsimple admin</h1>
        <span class="muted">page-types editor</span>
        <span class="spacer"></span>
        <span class="muted">
          claude proxy:{' '}
          <span style={`color: ${proxyOk ? '#9bff9b' : '#ff9b9b'}`}>{proxyOk ? 'connected' : 'unreachable'}</span>
        </span>
      </header>
      <div class="layout">
        <aside>
          <h2>Page types</h2>
          <ul>
            {pageTypes.map((n) => (
              <li>
                <a href={`/pt/${n}`} class={n === active ? 'active' : ''}>
                  {n}
                </a>
              </li>
            ))}
          </ul>
          <h2>Create</h2>
          <a class="new-btn" href="/pt/new">+ new page-type</a>
        </aside>
        <main>{children}</main>
      </div>
    </body>
  </html>
);
