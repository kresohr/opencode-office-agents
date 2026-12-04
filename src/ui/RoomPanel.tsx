import { useState, type ReactNode } from 'react';
import { Icon } from './Icon';

interface Props {
  working: number;
  sessionsLive: number;
  agents: number;
  children: ReactNode;
}

const ZOOM_STEPS = [100, 125, 150] as const;

export function RoomPanel({ working, sessionsLive, agents, children }: Props) {
  const [zoom, setZoom] = useState<number>(100);
  const [collapsed, setCollapsed] = useState(false);

  const zoomIndex = ZOOM_STEPS.indexOf(zoom as (typeof ZOOM_STEPS)[number]);
  const canZoomOut = zoomIndex > 0;
  const canZoomIn = zoomIndex < ZOOM_STEPS.length - 1;

  return (
    <section id="os-room" className="os-room" tabIndex={-1} aria-label="Main office">
      <header className="os-room-head">
        <span className="os-room-tile" aria-hidden="true">
          <Icon name="room" size={15} />
        </span>
        <div className="os-room-heading">
          <h1>Main Office</h1>
          <span className="os-room-sub">
            <span className={`os-live-pill${working > 0 ? ' is-live' : ''}`}>
              <span className={`os-dot ${working > 0 ? 'is-live' : 'is-idle'}`} />
              {working} working
            </span>
            <span>{sessionsLive} session{sessionsLive === 1 ? '' : 's'} in office</span>
            <span>{agents} agent{agents === 1 ? '' : 's'}</span>
          </span>
        </div>
        <div className="os-room-tools">
          <div className="os-zoom" role="group" aria-label="Room zoom">
            <button
              type="button"
              aria-label="Zoom out"
              title="Zoom out"
              disabled={!canZoomOut}
              onClick={() => setZoom(ZOOM_STEPS[Math.max(0, zoomIndex - 1)])}
            >
              <Icon name="minus" size={13} />
            </button>
            <span>{zoom}%</span>
            <button
              type="button"
              aria-label="Zoom in"
              title="Zoom in"
              disabled={!canZoomIn}
              onClick={() => setZoom(ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, zoomIndex + 1)])}
            >
              <Icon name="plus" size={13} />
            </button>
          </div>
          <button
            type="button"
            className="os-room-tool"
            onClick={() => setZoom(100)}
            disabled={zoom === 100}
            title="Reset room zoom"
          >
            Fit
          </button>
          <button
            type="button"
            className="os-icon-btn"
            aria-label={collapsed ? 'Show office' : 'Collapse room'}
            aria-pressed={collapsed}
            title={collapsed ? 'Show office' : 'Collapse room'}
            onClick={() => setCollapsed((value) => !value)}
          >
            <Icon name={collapsed ? 'chevron-down' : 'chevron-up'} size={15} />
          </button>
        </div>
      </header>
      <div className={`os-room-frame${collapsed ? ' is-collapsed' : ''}`}>
        <div
          className="os-room-stage"
          style={{ width: `${zoom}%`, height: `${zoom}%` }}
          aria-hidden={collapsed}
        >
          {children}
          <div className="os-room-shade" aria-hidden="true" />
        </div>
        {collapsed && (
          <div className="os-room-collapsed">
            <span>Office hidden</span>
            <button type="button" className="os-room-tool" onClick={() => setCollapsed(false)}>
              Show office
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
