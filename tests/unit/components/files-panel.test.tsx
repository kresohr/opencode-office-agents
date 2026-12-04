import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FilesPanel } from '../../../src/ui/FilesPanel';
import { useStore } from '../../../src/state/store';
import { onComposerInsert } from '../../../src/lib/composer';
import type { OfficeBridge } from '../../../src/shared/types';

const root = [
  { name: 'src', path: 'src/', absolute: '/ws/src', type: 'directory' as const, ignored: false },
  { name: 'README.md', path: 'README.md', absolute: '/ws/README.md', type: 'file' as const, ignored: false },
  { name: 'notes.txt', path: 'notes.txt', absolute: '/ws/notes.txt', type: 'file' as const, ignored: false },
];
const src = [
  { name: 'app.ts', path: 'src/app.ts', absolute: '/ws/src/app.ts', type: 'file' as const, ignored: false },
];

let request: ReturnType<typeof vi.fn>;

beforeEach(() => {
  useStore.setState({
    office: {
      status: 'active',
      serverUrl: 'http://127.0.0.1:4096',
      workspace: '/ws',
      port: 4096,
    },
    toast: null,
  });
  request = vi.fn(async (_method: string, path: string) => {
    if (path.startsWith('/file?path=')) {
      const dir = decodeURIComponent(path.slice('/file?path='.length));
      return { ok: true, status: 200, data: dir === 'src/' ? src : root };
    }
    if (path.startsWith('/find/file?query=')) {
      const query = new URL(`http://local${path}`).searchParams.get('query') ?? '';
      return {
        ok: true,
        status: 200,
        data: query === 'src' ? ['src/', 'src/app.ts'] : ['notes.txt'],
      };
    }
    return { ok: false, status: 404, data: null, error: 'Not found' };
  });
  window.office = { request } as unknown as OfficeBridge;
});

describe('FilesPanel', () => {
  it('renders the workspace, navigates folders, searches, and emits an insert', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const inserted: string[] = [];
    const unsubscribe = onComposerInsert((text) => inserted.push(text));

    render(<FilesPanel onClose={onClose} />);

    await expect(screen.findByText('README.md')).resolves.toBeInTheDocument();
    expect(screen.getByText('src', { exact: true })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Open folder src' }));
    await expect(screen.findByText('app.ts')).resolves.toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('GET', '/file?path=src%2F', undefined);

    await user.click(screen.getByTestId('files-up'));
    await expect(screen.findByText('README.md')).resolves.toBeInTheDocument();

    await user.type(screen.getByTestId('files-search'), 'notes');
    const result = await screen.findByRole('button', {
      name: 'Insert @notes.txt into the composer',
    });
    await user.click(result);

    await waitFor(() => expect(inserted).toEqual(['@notes.txt']));
    expect(onClose).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('navigates into directories returned by file search instead of inserting them', async () => {
    const user = userEvent.setup();
    const inserted: string[] = [];
    const unsubscribe = onComposerInsert((text) => inserted.push(text));

    render(<FilesPanel onClose={() => {}} />);
    await expect(screen.findByText('README.md')).resolves.toBeInTheDocument();

    await user.type(screen.getByTestId('files-search'), 'src');
    const folder = await screen.findByRole('button', { name: 'Open folder src' });
    await user.click(folder);

    await expect(screen.findByText('app.ts')).resolves.toBeInTheDocument();
    expect(request).toHaveBeenCalledWith('GET', '/file?path=src%2F', undefined);
    expect(inserted).toEqual([]);
    unsubscribe();
  });
});
