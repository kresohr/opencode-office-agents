import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { agentLabel, projectDeskMap } from '../lib/format';
import { deskToScreen } from './OfficeCanvas';
import { asset } from '../lib/assets';

export function PermissionToasts() {
  const permissions = useStore((s) => s.permissions);
  const approve = useStore((s) => s.approve);
  const sessions = useStore((s) => s.sessions);
  const desks = useStore((s) => s.desks);
  const office = useStore((s) => s.office);
  const [, setTick] = useState(0);

  useEffect(() => {
    const onResize = () => setTick((t) => t + 1);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const current = permissions[0];
  if (!current) return null;

  const session = sessions.find((s) => s.id === current.sessionID);
  const agentName = session ? agentLabel(session) : 'An agent';
  const map = projectDeskMap(sessions, office?.workspace);
  const deskId = map.deskForSession[current.sessionID];
  const desk = deskId ? desks.find((d) => d.id === deskId) : undefined;
  const point = desk ? deskToScreen(desk) : null;

  return (
    <>
      {point && (
        <span
          className="alert-sprite"
          style={{
            left: point.x,
            top: point.y - 48,
            backgroundImage: `url(${asset('sprites/icon-r4-07.png')})`,
          }}
          aria-hidden="true"
        />
      )}
      <div className="permission-panel" data-testid="permission-toast" role="alertdialog" aria-label="Permission request">
        <div className="permission-warn">
          <span className="sprite-warn" style={{ backgroundImage: `url(${asset('sprites/icon-r4-07.png')})` }} aria-hidden="true" />
          <span>{agentName} needs PERMISSION: {current.permission}?</span>
        </div>
        {current.patterns.length > 0 && (
          <div className="permission-patterns">
            {current.patterns.map((p, i) => (
              <div key={`${p}-${i}`} className="ellipsis">{p}</div>
            ))}
          </div>
        )}
        <div className="permission-actions">
          <button className="btn btn-green" data-testid="permission-allow" onClick={() => void approve(current.id, 'once')} aria-label="Allow once">
            [ALLOW]
          </button>
          <button className="btn btn-red" data-testid="permission-deny" onClick={() => void approve(current.id, 'reject')} aria-label="Deny">
            [DENY]
          </button>
          <button className="btn btn-ghost" data-testid="permission-always" onClick={() => void approve(current.id, 'always')} aria-label="Always allow">
            [ALWAYS]
          </button>
          <span className="permission-queue">
            QUEUE {permissions.length > 1 ? `1 / ${permissions.length}` : '1 / 1'}
          </span>
        </div>
      </div>
    </>
  );
}
