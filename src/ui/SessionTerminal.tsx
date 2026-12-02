import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useStore } from '../state/store';
import { agentLabel } from '../lib/format';
import type { ChatMessage } from '../lib/office';
import type { MessagePart } from '../shared/types';
import { Markdown } from './Markdown';

interface Props {
  isTop?: boolean;
}

const TOOL_OUTPUT_LINES = 14;
const TOOL_OUTPUT_COLS = 240;
const THINKING_LIMIT = 360;
const MIN_TERMINAL_HEIGHT = 180;
const RESIZE_STEP = 24;
const RESIZE_STEP_LARGE = 64;
const FONT_SIZE_KEY = 'opencode-office.terminal.fontSize';
const FONT_SIZE_DEFAULT = 16;
const FONT_SIZE_MIN = 9;
const FONT_SIZE_MAX = 24;

function clampFontSize(value: number): number {
  return Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(value)));
}

function readStoredFontSize(): number {
  try {
    const raw = window.localStorage.getItem(FONT_SIZE_KEY);
    if (raw == null) return FONT_SIZE_DEFAULT;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) ? clampFontSize(parsed) : FONT_SIZE_DEFAULT;
  } catch {
    return FONT_SIZE_DEFAULT;
  }
}

function writeStoredFontSize(size: number): void {
  try {
    window.localStorage.setItem(FONT_SIZE_KEY, String(clampFontSize(size)));
  } catch {
    // Storage may be unavailable in hardened/embedded contexts; ignore.
  }
}

function WindowIcon({ kind }: { kind: 'minimize' | 'maximize' | 'restore' | 'close' }) {
  const props = {
    className: 'win-icon',
    width: 15,
    height: 15,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'square' as const,
    strokeLinejoin: 'miter' as const,
    'aria-hidden': true,
    focusable: false,
  };
  if (kind === 'minimize') {
    return (
      <svg {...props}>
        <path d="M3 6l5 5 5-5" />
        <path d="M3 13h10" opacity={0.5} />
      </svg>
    );
  }
  if (kind === 'maximize') {
    return (
      <svg {...props}>
        <path d="M2 6V2h4" />
        <path d="M14 6V2h-4" />
        <path d="M2 10v4h4" />
        <path d="M14 10v4h-4" />
      </svg>
    );
  }
  if (kind === 'restore') {
    return (
      <svg {...props}>
        <path d="M6 2v4H2" />
        <path d="M10 2v4h4" />
        <path d="M6 14v-4H2" />
        <path d="M10 14v-4h4" />
      </svg>
    );
  }
  return (
    <svg {...props}>
      <path d="M3 3l10 10" />
      <path d="M13 3L3 13" />
    </svg>
  );
}

type ToolTone = 'running' | 'done' | 'error';

function toolTone(status: string | undefined): { tone: ToolTone; label: string } {
  switch (status) {
    case 'completed':
      return { tone: 'done', label: 'DONE' };
    case 'error':
      return { tone: 'error', label: 'ERROR' };
    default:
      return { tone: 'running', label: 'RUNNING' };
  }
}

function Thinking({ text }: { text: string }) {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const clipped = trimmed.length > THINKING_LIMIT ? `${trimmed.slice(0, THINKING_LIMIT)}…` : trimmed;
  return (
    <div className="term-think">
      <span className="term-think-label">◌ THINKING</span>
      <span className="term-think-text">{clipped}</span>
    </div>
  );
}

function ToolCard({ part }: { part: MessagePart }) {
  const state = part.state;
  const status = state?.status ?? 'pending';
  const { tone, label } = toolTone(status);
  const tool = part.tool ?? 'tool';
  const title = state?.title ?? '';
  // Keep the canonical line "$ bash [completed] Ran tests" in one text node.
  const head = `$ ${tool} [${status}] ${title}`.trim();
  const raw = state?.output ?? '';
  const lines = raw ? raw.split('\n') : [];
  const shown = lines.slice(0, TOOL_OUTPUT_LINES).map((line) => line.slice(0, TOOL_OUTPUT_COLS));
  const omitted = Math.max(0, lines.length - TOOL_OUTPUT_LINES);
  return (
    <div className={`term-tool-card is-${tone}`}>
      <div className="term-tool-top">
        <span className="term-tool-cmd">{head}</span>
        <span className={`term-chip is-${tone}`}>{label}</span>
      </div>
      {raw && (
        <pre className="term-tool-out">
          {shown.join('\n')}
          {omitted > 0 ? `\n… ${omitted} more line${omitted === 1 ? '' : 's'} omitted` : ''}
        </pre>
      )}
    </div>
  );
}

function PartView({ part, role }: { part: MessagePart; role: ChatMessage['role'] }) {
  switch (part.type) {
    case 'text': {
      const text = part.text ?? '';
      if (!text.trim()) return null;
      // User input stays literal; assistant answers get read-only Markdown.
      if (role === 'user') {
        return <div className="term-text is-user">{text}</div>;
      }
      return <Markdown text={text} className="term-text term-markdown" />;
    }
    case 'reasoning':
    case 'thinking':
      return <Thinking text={part.text ?? ''} />;
    case 'tool':
      return <ToolCard part={part} />;
    case 'file': {
      const filename = (part as { filename?: string }).filename ?? 'attachment';
      return <div className="term-meta">[file] {filename}</div>;
    }
    case 'step-start':
      return <div className="term-step"><span>STEP</span></div>;
    case 'step-finish':
      return null;
    default: {
      if (typeof part.text === 'string' && part.text.trim()) {
        return <div className={`term-text ${role === 'user' ? 'is-user' : ''}`}>{part.text.slice(0, 2000)}</div>;
      }
      return <div className="term-meta">[{part.type}]</div>;
    }
  }
}

function MessageBlock({ msg, agentName }: { msg: ChatMessage; agentName: string }) {
  const parts = msg.parts ?? [];
  const isUser = msg.role === 'user';
  const hasContent = parts.some((part) => {
    if (part.type === 'step-finish') return false;
    if (part.type === 'text' || part.type === 'reasoning' || part.type === 'thinking') {
      return Boolean((part.text ?? '').trim());
    }
    return true;
  });
  if (!hasContent) return null;
  const role = isUser ? 'YOU' : agentName;
  return (
    <article className={`term-msg ${isUser ? 'term-msg-user' : 'term-msg-agent'}`}>
      <header className="term-msg-head">
        <span className="term-msg-role pixel">{role}</span>
        <span className="term-msg-arrow" aria-hidden="true">▸</span>
      </header>
      <div className="term-msg-body">
        {parts.map((part) => (
          <PartView key={part.id} part={part} role={msg.role} />
        ))}
      </div>
    </article>
  );
}

export function SessionTerminal({ isTop = true }: Props) {
  const sessionId = useStore((s) => s.selectedSession);
  const sessions = useStore((s) => s.sessions);
  const messages = useStore((s) => s.messages);
  const providers = useStore((s) => s.providers);
  const storeModel = useStore((s) => s.model);
  const agents = useStore((s) => s.agents);
  const logsOpen = useStore((s) => s.logsOpen);
  const closeSession = useStore((s) => s.closeSession);
  const setLogsOpen = useStore((s) => s.setLogsOpen);
  const loadMessages = useStore((s) => s.loadMessages);
  const abort = useStore((s) => s.abort);

  const session = useMemo(() => sessions.find((s) => s.id === sessionId), [sessions, sessionId]);
  const agentInfo = agents.find((a) => a.name === session?.agent);
  const modelId = agentInfo?.model?.modelID ?? session?.model?.id ?? storeModel?.modelID ?? null;
  const providerId = agentInfo?.model?.providerID ?? session?.model?.providerID ?? storeModel?.providerID ?? null;
  const provider = providers?.providers?.find((p) => p.id === providerId);
  const modelName = modelId ? (provider?.models?.[modelId]?.name ?? modelId) : null;
  const list = sessionId ? messages[sessionId] ?? [] : [];
  const [follow, setFollow] = useState(true);
  const [fontSize, setFontSize] = useState<number>(() => readStoredFontSize());
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  const [panelHeight, setPanelHeight] = useState<number | null>(null);
  const [maximized, setMaximized] = useState(false);
  const [resizing, setResizing] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null);

  const changeFontSize = (delta: number) => {
    const next = clampFontSize(fontSize + delta);
    setFontSize(next);
    writeStoredFontSize(next);
  };

  const availableHeight = () => {
    const viewport = sectionRef.current?.parentElement?.clientHeight ?? 0;
    return Math.max(MIN_TERMINAL_HEIGHT, viewport > 0 ? viewport : window.innerHeight);
  };

  const clampHeight = (height: number) =>
    Math.round(Math.min(Math.max(height, MIN_TERMINAL_HEIGHT), availableHeight()));

  const currentHeight = () => {
    if (panelHeight != null) return panelHeight;
    const measured = sectionRef.current?.getBoundingClientRect().height ?? 0;
    return measured > 0 ? measured : MIN_TERMINAL_HEIGHT;
  };

  const beginResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (maximized) return;
    const el = sectionRef.current;
    if (!el) return;
    e.preventDefault();
    e.currentTarget.focus();
    const startHeight = el.getBoundingClientRect().height || currentHeight();
    dragRef.current = { startY: e.clientY, startHeight };
    setPanelHeight(clampHeight(startHeight));
    setResizing(true);
  };

  const resizeByKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const step = e.shiftKey ? RESIZE_STEP_LARGE : RESIZE_STEP;
    const next = currentHeight() + (e.key === 'ArrowUp' ? step : -step);
    setPanelHeight(clampHeight(next));
  };

  useEffect(() => {
    return () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    };
  }, []);

  // Keep the resize listeners on window for the whole gesture, and always
  // remove them when the drag ends or the terminal unmounts.
  useEffect(() => {
    if (!resizing) return;
    const onMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      e.preventDefault();
      setPanelHeight(clampHeight(drag.startHeight + (drag.startY - e.clientY)));
    };
    const onEnd = () => {
      dragRef.current = null;
      setResizing(false);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
  }, [resizing]);

  // Collapsing or closing the session must drop any maximized state so the
  // next open starts back at the docked overlay.
  useEffect(() => {
    if (!logsOpen) setMaximized(false);
  }, [logsOpen]);
  useEffect(() => {
    if (!sessionId) return;
    if (!messages[sessionId]) void loadMessages(sessionId);
  }, [sessionId, messages, loadMessages]);

  useEffect(() => {
    if (!follow) return;
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, list, follow, sessionId, logsOpen]);

  useEffect(() => {
    if (!sessionId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTop) {
        const el = e.target as HTMLElement | null;
        const tag = el?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || el?.isContentEditable) return;
        e.preventDefault();
        setMaximized(false);
        closeSession();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sessionId, isTop, closeSession]);

  if (!sessionId || !logsOpen) return null;

  const copyTranscript = async () => {
    const text = bodyRef.current?.innerText ?? '';
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(text);
      setCopyState('copied');
    } catch {
      setCopyState('error');
    }
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopyState('idle'), 1200);
  };

  const title = `ACTIVE SESSION: ${agentLabel(session)}`;
  const busy = list.some((m) =>
    (m.parts ?? []).some((p) => p.type === 'tool' && p.state && (p.state.status === 'running' || p.state.status === 'pending')),
  );

  // Context occupancy is the token footprint of the most recent assistant turn
  // (prompt + cache read + generated), which is what fills the model window.
  // session.tokens.input is cumulative billing across turns, not live context.
  type Usage = { input?: number; output?: number; reasoning?: number; total?: number; cache?: { read?: number } };
  const lastAssistant = list.findLast((m) => m.role === 'assistant' && (m as { tokens?: Usage }).tokens);
  const latest = (lastAssistant as { tokens?: Usage } | undefined)?.tokens;
  const billedTokens = session?.tokens
    ? (session.tokens.input ?? 0) + (session.tokens.output ?? 0) + (session.tokens.reasoning ?? 0)
    : 0;
  const contextUsed = latest
    ? latest.total ?? (latest.input ?? 0) + (latest.cache?.read ?? 0) + (latest.output ?? 0) + (latest.reasoning ?? 0)
    : billedTokens;
  const sessionModelId = session?.model?.id ?? storeModel?.modelID;
  const sessionProviderId = session?.model?.providerID ?? storeModel?.providerID;
  const sessionProvider = providers?.providers?.find((p) => p.id === sessionProviderId);
  const sessionModelInfo = sessionModelId && sessionProvider ? sessionProvider.models[sessionModelId] : undefined;
  // Advertised maximum context window for the model (from /config/providers),
  // NOT free space remaining in this session.
  const cap = sessionModelInfo?.limit?.context ?? 100000;
  const deg = Math.round(Math.min(1, contextUsed / cap) * 360);
  const fmt = (n: number) =>
    n >= 1_000_000
      ? `${(n / 1_000_000).toFixed(1)}M`
      : n >= 1000
        ? `${(n / 1000).toFixed(1)}k`
        : String(n);

  return (
    <section
      ref={sectionRef}
      className={`session-logs${maximized ? ' is-maximized' : ''}${resizing ? ' is-resizing' : ''}`}
      data-testid="terminal"
      aria-label={title}
      style={!maximized && panelHeight != null ? { height: panelHeight } : undefined}
    >
      {!maximized && (
        <div
          className="session-logs-resize"
          data-testid="terminal-resize"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize terminal"
          tabIndex={0}
          onPointerDown={beginResize}
          onKeyDown={resizeByKey}
        >
          <span aria-hidden="true">▁▁▁</span>
        </div>
      )}
      <div className="session-logs-head">
        <span aria-hidden="true">▤</span>
        <span className="ellipsis" style={{ maxWidth: 300 }}>{title}</span>
        <span className="spacer" />
        <span className="session-logs-model pixel">model: {modelName ?? 'default'}</span>
        {busy && <span className="led-live" aria-label="Session live"><span className="dot" />LIVE</span>}
        <button
          type="button"
          data-testid="terminal-font-dec"
          onClick={() => changeFontSize(-1)}
          aria-label="Decrease font size"
          title="Decrease font size"
          className="session-logs-font"
        >
          −
        </button>
        <button
          type="button"
          data-testid="terminal-font-inc"
          onClick={() => changeFontSize(1)}
          aria-label="Increase font size"
          title="Increase font size"
          className="session-logs-font"
        >
          +
        </button>
        <button
          type="button"
          className="win-btn"
          data-testid="terminal-collapse"
          onClick={() => {
            setMaximized(false);
            setLogsOpen(false);
          }}
          aria-label="Collapse terminal"
          title="Collapse"
        >
          <WindowIcon kind="minimize" />
        </button>
        <button
          type="button"
          className="win-btn"
          data-testid="terminal-maximize"
          aria-pressed={maximized}
          onClick={() => setMaximized((m) => !m)}
          aria-label={maximized ? 'Restore terminal' : 'Maximize terminal'}
          title={maximized ? 'Restore terminal' : 'Maximize terminal'}
        >
          <WindowIcon kind={maximized ? 'restore' : 'maximize'} />
        </button>
        <button
          type="button"
          className="win-btn close"
          data-testid="terminal-close"
          onClick={() => {
            setMaximized(false);
            closeSession();
          }}
          aria-label="Close session terminal"
          title="Close"
        >
          <WindowIcon kind="close" />
        </button>
      </div>

      <div ref={bodyRef} className="terminal-body session-logs-body scanlines" style={{ fontSize }} role="log" aria-live="polite">
        {list.length === 0 && <div className="term-empty">waiting for output…</div>}
        {list.map((msg) => (
          <MessageBlock key={msg.id} msg={msg} agentName={agentLabel(session)} />
        ))}
        {busy && <span className="term-ok">▌</span>}
      </div>

      <div className="session-logs-foot">
        <button
          type="button"
          className="btn btn-ghost"
          data-testid="terminal-autoscroll"
          aria-pressed={follow}
          onClick={() => setFollow((f) => !f)}
          title="Toggle auto-scroll"
        >
          {follow ? 'AUTO-SCROLL: ON' : 'AUTO-SCROLL: OFF'}
        </button>
        <button
          type="button"
          className={`btn btn-ghost copy-status ${copyState !== 'idle' ? `is-${copyState}` : ''}`}
          data-testid="terminal-copy"
          aria-label="Copy transcript"
          title="Copy visible transcript"
          onClick={() => void copyTranscript()}
        >
          {copyState === 'copied' ? 'COPIED' : copyState === 'error' ? 'COPY FAILED' : 'COPY'}
        </button>
        <span
          className="session-logs-context"
          title={`${fmt(contextUsed)} in latest turn / ${fmt(cap)} model context window · ${fmt(billedTokens)} billed total · $${typeof session?.cost === 'number' ? session.cost.toFixed(3) : '0.000'}`}
        >
          <span
            className="session-logs-dot"
            style={{ background: `conic-gradient(var(--amber) ${deg}deg, rgba(255,179,71,0.2) ${deg}deg)` }}
            aria-hidden="true"
          />
          {fmt(contextUsed)} / {fmt(cap)} ctx · ${typeof session?.cost === 'number' ? session.cost.toFixed(3) : '0.000'}
        </span>
        <span className="spacer" />
        <button
          type="button"
          className="btn btn-red"
          data-testid="terminal-abort"
          aria-label="Abort this session"
          onClick={() => {
            if (!sessionId) return;
            void abort(sessionId);
          }}
        >
          ABORT
        </button>
      </div>
    </section>
  );
}
