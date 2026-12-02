import { useEffect, useState } from 'react';
import { useStore } from '../state/store';
import { agentLabel } from '../lib/format';
import { sceneToScreen } from './OfficeCanvas';
import { ROOM } from '../data/room';
import { asset } from '../lib/assets';

export function PermissionToasts() {
  const permissions = useStore((s) => s.permissions);
  const approve = useStore((s) => s.approve);
  const sessions = useStore((s) => s.sessions);
  const providers = useStore((s) => s.providers);
  const storeModel = useStore((s) => s.model);
  const agents = useStore((s) => s.agents);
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
  const agentInfo = agents.find((a) => a.name === session?.agent);
  const modelId = agentInfo?.model?.modelID ?? session?.model?.id ?? storeModel?.modelID ?? null;
  const providerId = agentInfo?.model?.providerID ?? session?.model?.providerID ?? storeModel?.providerID ?? null;
  const provider = providers?.providers?.find((p) => p.id === providerId);
  const modelName = modelId ? (provider?.models?.[modelId]?.name ?? modelId) : null;
  // Anchor the alert sprite near the top of the open floor while the
  // permission panel itself stays centred.
  const point = sceneToScreen(ROOM.width / 2, ROOM.height * 0.34);

  return (
    <>
      {point && (
        <span
          className="alert-sprite"
          style={{
            left: point.x,
            top: point.y - 48,
            backgroundImage: `url(${asset('sprites/icons/alert.png')})`,
          }}
          aria-hidden="true"
        />
      )}
      <div className="permission-panel" data-testid="permission-toast" role="alertdialog" aria-label="Permission request">
        <div className="permission-warn">
          <span className="sprite-warn" style={{ backgroundImage: `url(${asset('sprites/icons/alert.png')})` }} aria-hidden="true" />
          <span>{agentName} needs PERMISSION: {current.permission}?</span>
        </div>
        <div style={{ fontSize: 10, color: 'var(--amber)', marginLeft: 31, marginTop: 2 }}>
          model: {modelName ?? 'default'}
        </div>
        {current.patterns.length > 0 && (
          <div className="permission-patterns">
            {current.patterns.map((p, i) => (
              <div key={`${p}-${i}`} className="ellipsis">{p}</div>
            ))}
          </div>
        )}
        <div className="permission-actions">
          <button type="button" className="btn btn-green" data-testid="permission-allow" onClick={() => void approve(current.id, 'once')} aria-label="Allow once">
            [ALLOW]
          </button>
          <button type="button" className="btn btn-red" data-testid="permission-deny" onClick={() => void approve(current.id, 'reject')} aria-label="Deny">
            [DENY]
          </button>
          <button type="button" className="btn btn-ghost" data-testid="permission-always" onClick={() => void approve(current.id, 'always')} aria-label="Always allow">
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
