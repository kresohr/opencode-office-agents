import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EditorView } from '@codemirror/view';
import { FileEditor } from '../../../src/ui/FileEditor';
import type { WorkspaceFileContent, WorkspaceFileSaveResult } from '../../../src/shared/types';

vi.mock('../../../src/lib/office', () => ({
  readWorkspaceFile: vi.fn(),
  writeWorkspaceFile: vi.fn(),
}));

import * as office from '../../../src/lib/office';

function file(content: string, path = 'notes.txt'): WorkspaceFileContent {
  return { path, content, size: new TextEncoder().encode(content).length };
}

function getView(): EditorView {
  const host = screen.getByTestId('editor-surface');
  const view = EditorView.findFromDOM(host);
  if (!view) throw new Error('CodeMirror view was not mounted');
  return view;
}

beforeEach(() => {
  vi.mocked(office.readWorkspaceFile).mockReset();
  vi.mocked(office.writeWorkspaceFile).mockReset();
  vi.mocked(office.readWorkspaceFile).mockResolvedValue(file('hello\nworld\n'));
  vi.mocked(office.writeWorkspaceFile).mockImplementation(
    async (path, content): Promise<WorkspaceFileSaveResult> => ({
      path,
      size: new TextEncoder().encode(content).length,
    }),
  );
});

describe('FileEditor', () => {
  it('loads a file, marks edits, and saves the new baseline', async () => {
    const user = userEvent.setup();
    render(<FileEditor path="notes.txt" onClose={() => {}} />);

    expect(screen.getByTestId('editor-loading')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('editor-surface')).toBeInTheDocument());

    expect(screen.getByRole('heading', { name: 'notes.txt' })).toBeInTheDocument();
    expect(screen.getByText('notes.txt', { selector: '.os-editor-path' })).toBeInTheDocument();
    expect(office.readWorkspaceFile).toHaveBeenCalledWith('notes.txt');
    expect(screen.getByText(/Plain text/)).toBeInTheDocument();

    const view = getView();
    expect(view.state.doc.toString()).toBe('hello\nworld\n');

    act(() => {
      view.dispatch({ changes: { from: view.state.doc.length, insert: 'again\n' } });
    });

    expect(screen.getByTestId('editor-dirty')).toBeInTheDocument();
    const save = screen.getByTestId('editor-save');
    expect(save).toBeEnabled();

    await user.click(save);

    await waitFor(() =>
      expect(office.writeWorkspaceFile).toHaveBeenCalledWith('notes.txt', 'hello\nworld\nagain\n'),
    );
    await waitFor(() => expect(screen.queryByTestId('editor-dirty')).not.toBeInTheDocument());
    expect(screen.getByTestId('editor-saved')).toBeInTheDocument();
    expect(save).toBeDisabled();
  });

  it('shows the friendly bridge error and offers a retry', async () => {
    vi.mocked(office.readWorkspaceFile)
      .mockRejectedValueOnce(new Error('Binary files cannot be edited'))
      .mockResolvedValueOnce(file('ok\n'));

    const user = userEvent.setup();
    render(<FileEditor path="logo.png" onClose={() => {}} />);

    const alert = await screen.findByTestId('editor-error');
    expect(alert).toHaveTextContent('Could not open file');
    expect(alert).toHaveTextContent('Binary files cannot be edited');

    await user.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByTestId('editor-surface')).toBeInTheDocument());
    expect(office.readWorkspaceFile).toHaveBeenCalledTimes(2);
  });

  it('confirms before discarding unsaved changes', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const confirm = vi.spyOn(window, 'confirm');

    render(<FileEditor path="notes.txt" onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId('editor-surface')).toBeInTheDocument());

    const view = getView();
    act(() => {
      view.dispatch({ changes: { from: 0, insert: 'edited\n' } });
    });
    expect(screen.getByTestId('editor-dirty')).toBeInTheDocument();

    confirm.mockReturnValueOnce(false);
    await user.click(screen.getByTestId('editor-back'));
    expect(confirm).toHaveBeenCalledWith('Discard unsaved changes to notes.txt?');
    expect(onClose).not.toHaveBeenCalled();

    confirm.mockReturnValueOnce(true);
    await user.click(screen.getByTestId('editor-back'));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('leaves without prompting when the file is unchanged', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const confirm = vi.spyOn(window, 'confirm');

    render(<FileEditor path="notes.txt" onClose={onClose} />);
    await waitFor(() => expect(screen.getByTestId('editor-surface')).toBeInTheDocument());

    await user.click(screen.getByTestId('editor-back'));
    expect(confirm).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('renders an editable empty file with a placeholder', async () => {
    vi.mocked(office.readWorkspaceFile).mockResolvedValue(file(''));
    render(<FileEditor path="empty.txt" onClose={() => {}} />);
    await waitFor(() => expect(screen.getByTestId('editor-surface')).toBeInTheDocument());

    expect(getView().state.doc.toString()).toBe('');
    expect(await screen.findByText('Empty file — start typing to add content.')).toBeInTheDocument();
    expect(screen.getAllByText('0 B').length).toBeGreaterThan(0);
  });
});
