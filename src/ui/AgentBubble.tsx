import { asset } from '../lib/assets';

export type BubbleIcon = 'alert' | 'question' | 'check' | 'cross' | 'dots' | 'chat';

export interface AgentBubbleData {
  sessionId: string;
  x: number;
  y: number;
  name: string;
  model: string | null;
  text: string;
  icon: BubbleIcon | null;
  working: boolean;
  latest: boolean;
  variant: string;
}

const ICONS: Record<BubbleIcon, string> = {
  alert: asset('sprites/icons/alert.png'),
  question: asset('sprites/icons/question.png'),
  check: asset('sprites/icons/check.png'),
  cross: asset('sprites/icons/cross.png'),
  dots: asset('sprites/icons/dots.png'),
  chat: asset('sprites/icons/chat.png'),
};

function initials(name: string): string {
  const parts = name.replace(/[-_]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  return `${parts[0]?.[0] ?? ''}${parts[1]?.[0] ?? ''}`.toUpperCase() || 'OC';
}

interface Props {
  data: AgentBubbleData;
  onOpen: (sessionId: string) => void;
}

export function AgentBubble({ data, onOpen }: Props) {
  const status = data.working ? 'Working' : 'Idle';
  return (
    <button
      type="button"
      className={`os-bubble${data.working ? ' is-working' : ' is-idle'}${data.icon === 'alert' ? ' is-alert' : ''}`}
      data-testid="bubble"
      data-session-id={data.sessionId}
      data-working={data.working ? 'true' : 'false'}
      data-variant={data.variant}
      onClick={() => onOpen(data.sessionId)}
      aria-label={`Open ${data.name} session`}
      style={{ left: data.x, top: data.y }}
    >
      <span className="os-bubble-avatar" aria-hidden="true">
        {initials(data.name)}
        <span className={`os-bubble-presence${data.working ? ' is-live' : ''}`} />
      </span>
      <span className="os-bubble-main">
        <span className="os-bubble-top">
          <span className="os-bubble-name">{data.name}</span>
          <span className={`os-bubble-status${data.working ? ' is-live' : ''}`}>{status}</span>
        </span>
        <span className="os-bubble-sub">
          {data.model ?? 'Local agent'}
          {data.latest && (
            <span className="os-bubble-latest" data-testid="bubble-latest">
              <span className="os-dot is-live" aria-hidden="true" />
              Latest active
            </span>
          )}
        </span>
        {data.working ? (
          <span className="os-bubble-text" title={data.text}>
            {data.text}
          </span>
        ) : (
          <span className="os-bubble-hint">Open session</span>
        )}
      </span>
      {data.icon && (
        <span
          className="os-bubble-icon"
          data-testid="bubble-icon"
          style={{ backgroundImage: `url(${ICONS[data.icon]})` }}
          aria-hidden="true"
        />
      )}
      {data.working && <span className="pixel-spinner" data-testid="bubble-spinner" aria-hidden="true" />}
    </button>
  );
}
