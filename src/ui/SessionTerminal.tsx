import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from '../state/store';
import { agentLabel } from '../lib/format';
import type { ChatMessage } from '../lib/office';
import type { MessagePart } from '../shared/types';

interface Props {
  isTop?: boolean;
}

function partLines(part: MessagePart): { className: string; text: string }[] | null {
  switch (part.type) {
    case 'text':
      return (part.text ?? '').split('\n').map((line) => ({ className: 'term-line', text: line }));
    case 'reasoning':
    case 'thinking':
      return [{ className: 'term-line term-reason', text: `[thinking] ${(part.text ?? '').slice(0, 220)}` }];
    case 'tool': {
      const st = part.state;
      const status = st?.status ?? 'pending';
      const head = `$ ${part.tool ?? 'tool'} [${status}] ${st?.title ?? ''}`.trim();
      const out = st?.output ? st.output.split('\n').slice(0, 14).map((l) => `  ${l}`.slice(0, 240)) : [];
      const err = status === 'error';
      return [
        { className: `term-line term-tool${err ? ' term-err' : ''}`, text: head },
        ...out.map((line) => ({ className: 'term-line muted', text: line })),
      ];
    }
    case 'file':
      return [{ className: 'term-line term-reason', text: `[file] ${(part as { filename?: string }).filename ?? 'attachment'}` }];
    case 'step-start':
      return [{ className: 'term-line term-reason', text: '— step —' }];
    case 'step-finish':
      return null;
    default: {
      if (typeof part.text === 'string' && part.text) {
        return [{ className: 'term-line', text: part.text.slice(0, 2000) }];
      }
      return [{ className: 'term-line muted', text: `[${part.type}]` }];
    }
  }
}

function messageLines(msg: ChatMessage): { className: string; text: string }[] {
  const lines: { className: string; text: string }[] = [];
  const prefix = msg.role === 'user' ? 'user> ' : '';
  const parts = msg.parts ?? [];
  for (const part of parts) {
    const out = partLines(part);
    if (!out) continue;
    out.forEach((line, i) => {
      lines.push({
        className: `${line.className}${msg.role === 'user' ? ' term-user' : ''}`,
        text: i === 0 ? prefix + line.text : `      ${line.text}`,
      });
    });
  }
  return lines;
}

export function SessionTerminal({ isTop = true }: Props) {
  const sessionId = useStore((s) => s.selectedSession);
  const sessions = useStore((s) => s.sessions);
  const messages = useStore((s) => s.messages);
  const closeSession = useStore((s) => s.closeSession);
  const loadMessages = useStore((s) => s.loadMessages);
  const abort = useStore((s) => s.abort);
  const sendPrompt = useStore((s) => s.sendPrompt);

  const session = useMemo(() => sessions.find((s) => s.id === sessionId), [sessions, sessionId]);
  const list = sessionId ? messages[sessionId] ?? [] : [];
  const [follow, setFollow] = useState(true);
  const [reply, setReply] = useState('');
  const [pos, setPos] = useState({ x: 36, y: 92 });
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!sessionId) return;
    if (!messages[sessionId]) void loadMessages(sessionId);
  }, [sessionId, messages, loadMessages]);

  useEffect(() => {
    if (!follow) return;
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, list, follow, sessionId]);

  useEffect(() => {
    if (!sessionId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTop) {
        e.preventDefault();
        closeSession();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sessionId, isTop, closeSession]);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (!dragRef.current) return;
      setPos({
        x: Math.max(0, Math.min(window.innerWidth - 200, e.clientX - dragRef.current.dx)),
        y: Math.max(0, Math.min(window.innerHeight - 80, e.clientY - dragRef.current.dy)),
      });
    };
    const up = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, []);

  if (!sessionId) return null;

  const title = `ACTIVE SESSION: ${agentLabel(session)}`;
  const busy = list.some((m) =>
    (m.parts ?? []).some((p) => p.type === 'tool' && p.state && (p.state.status === 'running' || p.state.status === 'pending')),
  );

  const submitReply = () => {
    const value = reply.trim();
    if (!value) return;
    setReply('');
    void sendPrompt(value, []);
  };

  return (
    <section
      className="modal-frame"
      data-testid="terminal"
      style={{ left: pos.x, top: pos.y, width: 540, height: 430, maxWidth: 'calc(100vw - 24px)' }}
      aria-label={title}
    >
      <div
        className="modal-titlebar"
        onPointerDown={(e) => {
          dragRef.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y };
        }}
      >
        <span aria-hidden="true">▤</span>
        <span className="ellipsis" style={{ maxWidth: 300 }}>{title}</span>
        <span className="spacer" />
        {busy && <span className="led-live" aria-label="Session live"><span className="dot" />LIVE</span>}
        <button className="win-btn close" data-testid="terminal-close" onClick={closeSession} aria-label="Close session terminal" title="Close">
          X
        </button>
      </div>

      <div ref={bodyRef} className="terminal-body scanlines" style={{ position: 'relative' }} role="log" aria-live="polite">
        {list.length === 0 && <div className="term-line muted">waiting for output…</div>}
        {list.map((msg) => (
          <div key={msg.id}>
            {messageLines(msg).map((line, i) => (
              <div key={`${msg.id}-${i}`} className={line.className}>
                {line.text}
              </div>
            ))}
            <div className="term-divider" />
          </div>
        ))}
        {busy && <span className="term-ok">▌</span>}
      </div>

      <div style={{ padding: 8, borderTop: '2px solid #000', background: 'var(--slate-800)', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div className="row" style={{ gap: 6 }}>
          <input
            className="input grow"
            data-testid="terminal-input"
            placeholder="follow-up instruction…"
            aria-label="Follow-up instruction"
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                submitReply();
              }
            }}
          />
          <button className="btn btn-amber" data-testid="terminal-send" onClick={submitReply} aria-label="Send follow-up">
            SEND
          </button>
        </div>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <button
            className="btn btn-ghost"
            data-testid="terminal-autoscroll"
            aria-pressed={follow}
            onClick={() => setFollow((f) => !f)}
            title="Toggle auto-scroll"
          >
            {follow ? 'AUTO-SCROLL: ON' : 'AUTO-SCROLL: OFF'}
          </button>
          <button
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
      </div>
    </section>
  );
}
