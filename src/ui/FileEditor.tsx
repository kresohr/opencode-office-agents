import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorState, type Extension } from '@codemirror/state';
import {
  EditorView,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  placeholder,
  rectangularSelection,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, defaultHighlightStyle, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from '@codemirror/autocomplete';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { oneDark } from '@codemirror/theme-one-dark';
import { json } from '@codemirror/lang-json';
import { javascript } from '@codemirror/lang-javascript';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { yaml } from '@codemirror/lang-yaml';
import { readWorkspaceFile, writeWorkspaceFile } from '../lib/office';
import { Icon } from './Icon';

interface Props {
  /** Workspace-relative path of the file to edit. */
  path: string;
  /** Returns to the file listing (clears the editing path in App). */
  onClose: () => void;
  /** Lets App warn before rail navigation discards unsaved edits. */
  onDirtyChange?: (dirty: boolean) => void;
}

function basename(value: string): string {
  const clean = value.replace(/[/\\]+$/, '');
  if (!clean) return value || '';
  return clean.split(/[/\\]/).pop() || clean;
}

function extensionOf(path: string): string {
  const name = basename(path);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** Pick a CodeMirror language extension by file extension; plain text otherwise. */
function languageFor(path: string): Extension {
  switch (extensionOf(path)) {
    case 'json':
    case 'jsonc':
      return json();
    case 'js':
    case 'mjs':
    case 'cjs':
      return javascript();
    case 'jsx':
      return javascript({ jsx: true });
    case 'ts':
      return javascript({ typescript: true });
    case 'tsx':
      return javascript({ typescript: true, jsx: true });
    case 'md':
    case 'markdown':
      return markdown();
    case 'py':
      return python();
    case 'css':
    case 'scss':
    case 'less':
      return css();
    case 'html':
    case 'htm':
    case 'svg':
      return html();
    case 'yml':
    case 'yaml':
      return yaml();
    default:
      return [];
  }
}

function languageLabel(path: string): string {
  switch (extensionOf(path)) {
    case 'json':
    case 'jsonc':
      return 'JSON';
    case 'js':
    case 'mjs':
    case 'cjs':
    case 'jsx':
      return 'JavaScript';
    case 'ts':
    case 'tsx':
      return 'TypeScript';
    case 'md':
    case 'markdown':
      return 'Markdown';
    case 'py':
      return 'Python';
    case 'css':
    case 'scss':
    case 'less':
      return 'CSS';
    case 'html':
    case 'htm':
    case 'svg':
      return 'HTML';
    case 'yml':
    case 'yaml':
      return 'YAML';
    default:
      return 'Plain text';
  }
}

/** Surface the bridge's friendly message without Electron's IPC wrapper. */
function messageFromError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const match = raw.match(/Error: (.+)$/);
  return (match ? match[1] : raw) || fallback;
}

function formatBytes(size: number): string {
  if (!Number.isFinite(size) || size < 0) return '';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

/** Retro-flavoured adjustments layered over one-dark. */
const editorTheme = EditorView.theme(
  {
    '&': {
      height: '100%',
      fontSize: '12px',
      backgroundColor: 'transparent',
    },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': {
      fontFamily: 'var(--os-mono)',
      lineHeight: '1.65',
    },
    '.cm-content': {
      padding: '10px 0',
      caretColor: 'var(--os-amber)',
    },
    '.cm-gutters': {
      backgroundColor: 'transparent',
      color: 'var(--os-faint)',
      borderRight: '1px solid var(--os-line)',
      paddingRight: '4px',
    },
    '.cm-activeLine': { backgroundColor: 'rgba(255, 255, 255, 0.026)' },
    '.cm-activeLineGutter': {
      backgroundColor: 'transparent',
      color: 'var(--os-amber)',
    },
    '.cm-cursor': { borderLeftColor: 'var(--os-amber)' },
    '.cm-selectionBackground, ::selection': {
      backgroundColor: 'rgba(240, 180, 94, 0.2) !important',
    },
    '.cm-placeholder': { color: 'var(--os-faint)', fontStyle: 'italic' },
    '.cm-panels': {
      backgroundColor: 'var(--os-raised)',
      color: 'var(--os-text)',
    },
    '.cm-searchMatch': { backgroundColor: 'rgba(240, 180, 94, 0.22)' },
    '.cm-searchMatch.cm-searchMatch-selected': {
      backgroundColor: 'rgba(240, 180, 94, 0.38)',
    },
  },
  { dark: true },
);

const editorExtensions: Extension = [
  lineNumbers(),
  highlightActiveLineGutter(),
  highlightSpecialChars(),
  history(),
  drawSelection(),
  dropCursor(),
  indentOnInput(),
  syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
  bracketMatching(),
  closeBrackets(),
  autocompletion(),
  rectangularSelection(),
  crosshairCursor(),
  highlightActiveLine(),
  highlightSelectionMatches(),
  placeholder('Empty file — start typing to add content.'),
  keymap.of([
    ...closeBracketsKeymap,
    ...defaultKeymap,
    ...searchKeymap,
    ...historyKeymap,
    ...completionKeymap,
    indentWithTab,
  ]),
];

type Status = 'loading' | 'ready' | 'error';

export function FileEditor({ path, onClose, onDirtyChange }: Props) {
  const [status, setStatus] = useState<Status>('loading');
  const [content, setContent] = useState('');
  const [savedContent, setSavedContent] = useState('');
  const [size, setSize] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [reloadKey, setReloadKey] = useState(0);

  const hostRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef('');
  const saveRef = useRef<() => void>(() => {});

  const dirty = status === 'ready' && content !== savedContent;
  const filename = basename(path);

  // Load (or reload) the file whenever the path changes.
  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    setError(null);
    setSaveError(null);
    setSaving(false);
    setSavedAt(null);
    setContent('');
    setSavedContent('');
    contentRef.current = '';
    setCursor({ line: 1, column: 1 });

    readWorkspaceFile(path)
      .then((file) => {
        if (cancelled) return;
        contentRef.current = file.content;
        setContent(file.content);
        setSavedContent(file.content);
        setSize(file.size);
        setStatus('ready');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(messageFromError(err, 'Could not open file'));
        setStatus('error');
      });

    return () => {
      cancelled = true;
    };
  }, [path, reloadKey]);

  // Build the CodeMirror instance only once the file content is available.
  useEffect(() => {
    if (status !== 'ready' || !hostRef.current) return;

    const view = new EditorView({
      state: EditorState.create({
        doc: contentRef.current,
        extensions: [
          oneDark,
          editorTheme,
          languageFor(path),
          editorExtensions,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              const next = update.state.doc.toString();
              contentRef.current = next;
              setContent(next);
              setSavedAt(null);
              setSaveError(null);
            }
            if (update.docChanged || update.selectionSet) {
              const head = update.state.selection.main.head;
              const line = update.state.doc.lineAt(head);
              setCursor({ line: line.number, column: head - line.from + 1 });
            }
          }),
        ],
      }),
      parent: hostRef.current,
    });

    view.focus();
    return () => {
      view.destroy();
    };
  }, [path, status, reloadKey]);

  const retry = useCallback(() => setReloadKey((key) => key + 1), []);

  const save = useCallback(async () => {
    if (saving || status !== 'ready' || content === savedContent) return;
    setSaving(true);
    setSaveError(null);
    try {
      const result = await writeWorkspaceFile(path, content);
      setSavedContent(content);
      setSize(result.size);
      setSavedAt(Date.now());
    } catch (err) {
      setSaveError(messageFromError(err, 'Could not save file'));
    } finally {
      setSaving(false);
    }
  }, [content, path, savedContent, saving, status]);

  useEffect(() => {
    saveRef.current = () => {
      void save();
    };
  }, [save]);

  // Cmd/Ctrl+S saves without leaving the editor.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Native close/refresh warning while there are unsaved edits.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  // Keep App's navigation guard in sync with the editor's dirty state.
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  const requestClose = useCallback(() => {
    if (dirty && !window.confirm(`Discard unsaved changes to ${filename}?`)) return;
    onClose();
  }, [dirty, filename, onClose]);

  const statusLabel = useMemo(() => {
    if (saveError) return saveError;
    if (dirty) return 'Unsaved changes';
    if (savedAt) return 'Saved';
    return 'Up to date';
  }, [dirty, saveError, savedAt]);

  return (
    <section className="os-editor" data-testid="file-editor" aria-label={`Editing ${path}`}>
      <header className="os-editor-head">
        <button
          type="button"
          className="os-editor-back"
          data-testid="editor-back"
          onClick={requestClose}
          title="Back to files"
        >
          <Icon name="chevron-left" size={12} />
          <span>Back to files</span>
        </button>

        <span className="os-editor-tile" aria-hidden="true">
          <Icon name="file" size={15} />
        </span>

        <div className="os-editor-heading">
          <div className="os-editor-title-row">
            <h1>{filename}</h1>
            {dirty ? (
              <span className="os-editor-dirty" data-testid="editor-dirty">
                <span className="dot" aria-hidden="true" />
                Unsaved
              </span>
            ) : savedAt ? (
              <span className="os-editor-saved" data-testid="editor-saved">
                <Icon name="check" size={11} />
                Saved
              </span>
            ) : null}
          </div>
          <span className="os-editor-path" title={path}>
            {path}
          </span>
        </div>

        <div className="os-editor-actions">
          <span className="os-editor-size">{formatBytes(size)}</span>
          <button
            type="button"
            className="os-button is-amber os-editor-save"
            data-testid="editor-save"
            onClick={() => void save()}
            disabled={!dirty || saving || status !== 'ready'}
            title="Save file (⌘S / Ctrl+S)"
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </header>

      <div className="os-editor-body">
        {status === 'loading' ? (
          <div className="os-files-state" data-testid="editor-loading" role="status">
            <span className="os-files-spinner" aria-hidden="true" />
            <p>Loading {filename}…</p>
          </div>
        ) : status === 'error' ? (
          <div className="os-files-state" data-testid="editor-error" role="alert">
            <span className="os-files-state-icon is-error" aria-hidden="true">
              <Icon name="alert" size={22} />
            </span>
            <h2>Could not open file</h2>
            <p>{error}</p>
            <div className="os-editor-state-actions">
              <button type="button" className="os-button" onClick={retry}>
                Retry
              </button>
              <button type="button" className="os-button is-amber" onClick={requestClose}>
                Back to files
              </button>
            </div>
          </div>
        ) : (
          <div ref={hostRef} className="os-editor-host" data-testid="editor-surface" />
        )}
      </div>

      {status === 'ready' && (
        <footer className="os-editor-status">
          <span>{languageLabel(path)}</span>
          <span className="os-editor-status-dot" aria-hidden="true" />
          <span>
            Ln {cursor.line}, Col {cursor.column}
          </span>
          <span className="os-editor-status-spacer" />
          <span
            className={saveError ? 'os-editor-save-error' : dirty ? 'os-editor-unsaved' : undefined}
            role={saveError ? 'alert' : undefined}
          >
            {statusLabel}
          </span>
          <span className="os-editor-status-dot" aria-hidden="true" />
          <span>{formatBytes(size)}</span>
        </footer>
      )}
    </section>
  );
}
