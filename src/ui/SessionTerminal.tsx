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
import { InlineApproval } from './InlineApproval';
import { Icon } from './Icon';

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

type ToolTone = 'running' | 'done' | 'error';

function toolTone(status: string | undefined): { tone: ToolTone; label: string } {
  switch (status) {
    case 'completed':
      return { tone: 'done', label: 'Completed' };
    case 'error':
      return { tone: 'error', label: 'Error' };
    default:
      return { tone: 'running', label: 'Running' };
  }
}

function initials(value: string): string {
  const parts = value.replace(/[-_]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  return `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase() || 'OC';
}

function Thinking({ text }: { text: string }) {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const clipped = trimmed.length > THINKING_LIMIT ? `${trimmed.slice(0, THINKING_LIMIT)}…` : trimmed;
  return (
    <div className="os-thinking">
      <span className="os-thinking-label">
        <Icon name="sparkles" size={11} />
        Thinking
      </span>
      <span className="os-thinking-text">{clipped}</span>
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
    <div className={`os-tool-card is-${tone}`}>
      <div className="os-tool-head">
        <span className="os-tool-icon" aria-hidden="true">
          <Icon name="terminal" size={12} />
        </span>
        <span className="os-tool-cmd">{head}</span>
        <span className={`os-tool-status is-${tone}`}>
          {tone === 'running' ? <span className="os-tool-spinner" aria-hidden="true" /> : <Icon name={tone === 'done' ? 'check' : 'alert'} size={11} />}
          {label}
        </span>
      </div>
      {raw && (
        <pre className="os-tool-out">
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
      // Typed user input stays literal, but synthetic text parts are agent
      // output injected as a user message (e.g. background subagent reports),
      // so they get the same read-only Markdown treatment as answers.
      const synthetic = (part as { synthetic?: boolean }).synthetic === true;
      if (role === 'user' && !synthetic) {
        return <div className="os-message-text is-user">{text}</div>;
      }
      return <Markdown text={text} className="os-message-text os-markdown" />;
    }
    case 'reasoning':
    case 'thinking':
      return <Thinking text={part.text ?? ''} />;
    case 'tool':
      return <ToolCard part={part} />;
    case 'file': {
      const filename = (part as { filename?: string }).filename ?? 'attachment';
      return (
        <div className="os-file-part">
          <Icon name="paperclip" size={12} />
          {filename}
        </div>
      );
    }
    case 'step-start':
      return <div className="os-step"><span>Step</span></div>;
    case 'step-finish':
      return null;
    default: {
      if (typeof part.text === 'string' && part.text.trim()) {
        return (
          <div className={`os-message-text${role === 'user' ? ' is-user' : ''}`}>
            {part.text.slice(0, 2000)}
          </div>
        );
      }
      return <div className="os-message-meta">[{part.type}]</div>;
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
  const role = isUser ? 'You' : agentName;
  return (
    <article className={`os-message${isUser ? ' is-user' : ' is-agent'}`}>
      <span className={`os-message-avatar${isUser ? ' is-you' : ''}`} aria-hidden="true">
        {initials(role)}
      </span>
      <div className="os-message-body">
        <header className="os-message-head">
          <span className="os-message-role">{role}</span>
        </header>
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
  const busySessions = useStore((s) => s.busySessions);
  const questions = useStore((s) => s.questions);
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
  // `busySessions` is authoritative: the server emits idle/status events that
  // clear it. Only fall back to tool-part state when there is no explicit flag
  // (e.g. a transcript loaded from history). An explicit `false` must win so a
  // stale `running` tool part cannot keep Live/Abort/auto-scroll alive after
  // the answer has been delivered.
  const toolRunning = list.some((m) =>
    (m.parts ?? []).some(
      (p) =>
        p.type === 'tool' &&
        p.state &&
        (p.state.status === 'running' || p.state.status === 'pending'),
    ),
  );
  const busy = sessionId ? busySessions[sessionId] ?? toolRunning : false;
  const [follow, setFollow] = useState(true);
  const [fontSize, setFontSize] = useState<number>(() => readStoredFontSize());
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'error'>('idle');
  const [panelHeight, setPanelHeight] = useState<number | null>(null);
  const [maximized, setMaximized] = useState(false);
  const [resizing, setResizing] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const positionedRef = useRef<string | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null);

  const changeFontSize = (delta: number) => {
    const next = clampFontSize(fontSize + delta);
    setFontSize(next);
    writeStoredFontSize(next);
  };

  const availableHeight = () => {
    // Clamp against the whole main content area, not the thin dock wrapper,
    // so keyboard resizing cannot grow past the visible terminal area.
    const section = sectionRef.current;
    const mainHeight = section?.closest('.os-main')?.clientHeight ?? 0;
    const parentHeight = section?.parentElement?.clientHeight ?? 0;
    const viewport = mainHeight > 0 ? mainHeight : parentHeight > 0 ? parentHeight : window.innerHeight;
    return Math.max(MIN_TERMINAL_HEIGHT, viewport);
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
    e.currentTarget.setPointerCapture?.(e.pointerId);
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
    window.addEventListener('blur', onEnd);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      window.removeEventListener('blur', onEnd);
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

  // Position at the newest output once per opened session (and whenever the
  // user turns auto-scroll back on). Idle transcript updates must not yank the
  // view away from where the user scrolled.
  useEffect(() => {
    if (!follow) {
      positionedRef.current = null;
      return;
    }
    if (!logsOpen || !sessionId) {
      positionedRef.current = null;
      return;
    }
    if (positionedRef.current === sessionId) return;
    const el = bodyRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    if (list.length > 0) positionedRef.current = sessionId;
  }, [follow, logsOpen, sessionId, messages, list.length]);

  // Follow streaming output only while the agent is actually working.
  useEffect(() => {
    if (!follow || !busy) return;
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [follow, busy, messages, sessionId]);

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
    const body = bodyRef.current;
    let text = '';
    if (body) {
      // Clone off-screen (not detached) so innerText reflects rendered text,
      // and strip approval UI the user does not expect in a transcript copy.
      const clone = body.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('.os-inline-approvals').forEach((node) => node.remove());
      clone.style.position = 'fixed';
      clone.style.left = '-10000px';
      clone.style.top = '0';
      clone.style.width = `${body.clientWidth}px`;
      document.body.appendChild(clone);
      text = clone.innerText;
      clone.remove();
    }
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
  const questionPending = Boolean(
    sessionId && questions.some((question) => question.sessionID === sessionId),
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
      className={`os-terminal${maximized ? ' is-maximized' : ''}${resizing ? ' is-resizing' : ''}`}
      data-testid="terminal"
      aria-label={title}
      style={!maximized && panelHeight != null ? { height: panelHeight } : undefined}
    >
      {!maximized && (
        <div
          className="os-terminal-resize"
          data-testid="terminal-resize"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize terminal"
          tabIndex={0}
          onPointerDown={beginResize}
          onKeyDown={resizeByKey}
        >
          <span aria-hidden="true" />
        </div>
      )}

      <header className="os-terminal-head">
        <span className={`os-terminal-avatar${busy ? ' is-live' : ''}`} aria-hidden="true">
          {initials(agentLabel(session))}
        </span>
        <div className="os-terminal-heading">
          <span className="os-terminal-title">{session?.title || agentLabel(session)}</span>
          <span className="os-terminal-meta">
            <span>Active session: {agentLabel(session)}</span>
            {modelName && <span>{modelName}</span>}
            {questionPending && (
              <span className="os-terminal-question" data-testid="terminal-question-pill">
                <span className="os-term-question-dot" aria-hidden="true" />
                Question
              </span>
            )}
            {busy && (
              <span className="os-terminal-live">
                <span className="os-dot is-live" />
                Live
              </span>
            )}
          </span>
        </div>
        <div className="os-terminal-actions">
          <button
            type="button"
            data-testid="terminal-font-dec"
            onClick={() => changeFontSize(-1)}
            aria-label="Decrease font size"
            title="Decrease font size"
            className="os-terminal-font"
          >
            A−
          </button>
          <button
            type="button"
            data-testid="terminal-font-inc"
            onClick={() => changeFontSize(1)}
            aria-label="Increase font size"
            title="Increase font size"
            className="os-terminal-font"
          >
            A+
          </button>
          <button
            type="button"
            className="os-terminal-win"
            data-testid="terminal-collapse"
            onClick={() => {
              setMaximized(false);
              setLogsOpen(false);
            }}
            aria-label="Collapse terminal"
            title="Collapse"
          >
            <Icon name="minimize" size={14} />
          </button>
          <button
            type="button"
            className="os-terminal-win"
            data-testid="terminal-maximize"
            aria-pressed={maximized}
            onClick={() => setMaximized((value) => !value)}
            aria-label={maximized ? 'Restore terminal' : 'Maximize terminal'}
            title={maximized ? 'Restore terminal' : 'Maximize terminal'}
          >
            <Icon name={maximized ? 'restore' : 'maximize'} size={14} />
          </button>
          <button
            type="button"
            className="os-terminal-win is-close"
            data-testid="terminal-close"
            onClick={() => {
              setMaximized(false);
              closeSession();
            }}
            aria-label="Close session terminal"
            title="Close"
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      </header>

      <div
        ref={bodyRef}
        className="os-terminal-body"
        style={{ fontSize }}
        role="log"
        aria-live="polite"
        aria-label={`${agentLabel(session)} transcript`}
      >
        <InlineApproval sessionId={sessionId} />
        {list.length === 0 && <div className="os-terminal-empty">Waiting for output…</div>}
        {list.map((msg) => (
          <MessageBlock key={msg.id} msg={msg} agentName={agentLabel(session)} />
        ))}
        {busy && <span className="os-terminal-caret" aria-hidden="true" />}
      </div>

      <footer className="os-terminal-foot">
        <button
          type="button"
          className="os-terminal-footer-btn"
          data-testid="terminal-autoscroll"
          aria-pressed={follow}
          onClick={() => setFollow((value) => !value)}
          title="Toggle auto-scroll"
        >
          <span className={`os-mini-switch${follow ? ' is-on' : ''}`} aria-hidden="true">
            <span />
          </span>
          Auto-scroll
        </button>
        <button
          type="button"
          className={`os-terminal-footer-btn${copyState !== 'idle' ? ` is-${copyState}` : ''}`}
          data-testid="terminal-copy"
          aria-label="Copy transcript"
          title="Copy visible transcript"
          onClick={() => void copyTranscript()}
        >
          <Icon name="files" size={12} />
          {copyState === 'copied' ? 'Copied' : copyState === 'error' ? 'Copy failed' : 'Copy'}
        </button>
        <span
          className="os-terminal-context"
          title={`${fmt(contextUsed)} in latest turn / ${fmt(cap)} model context window · ${fmt(billedTokens)} billed total · $${typeof session?.cost === 'number' ? session.cost.toFixed(3) : '0.000'}`}
        >
          <span
            className="os-terminal-context-dot"
            style={{ background: `conic-gradient(var(--os-amber) ${deg}deg, rgba(240,180,94,0.16) ${deg}deg)` }}
            aria-hidden="true"
          />
          {fmt(contextUsed)} / {fmt(cap)} ctx
          <span className="os-terminal-cost">${typeof session?.cost === 'number' ? session.cost.toFixed(3) : '0.000'}</span>
        </span>
        <span className="os-terminal-flex" />
        {busy && (
          <button
            type="button"
            className="os-terminal-abort"
            data-testid="terminal-abort"
            aria-label="Abort this session"
            onClick={() => {
              if (!sessionId) return;
              void abort(sessionId);
            }}
          >
            <Icon name="x" size={12} />
            Abort
          </button>
        )}
      </footer>
    </section>
  );
}
