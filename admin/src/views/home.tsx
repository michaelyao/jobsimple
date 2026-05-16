import type { FC } from 'hono/jsx';

export const Home: FC<{ pageTypes: string[] }> = ({ pageTypes }) => (
  <div class="editor-pane">
    <div class="empty-state">
      {pageTypes.length === 0 ? (
        <>
          <h2>No page types yet</h2>
          <p>Use the "+ new page-type" button in the sidebar to create your first one.</p>
        </>
      ) : (
        <>
          <h2>Select a page-type from the sidebar</h2>
          <p>{pageTypes.length} page-type{pageTypes.length === 1 ? '' : 's'} configured.</p>
        </>
      )}
    </div>
  </div>
);
