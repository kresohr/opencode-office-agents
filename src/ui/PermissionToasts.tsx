import { useStore } from '../state/store';
import { agentLabel } from '../lib/format';
import { Icon } from './Icon';

export function PermissionToasts() {
  const permissions = useStore((s) => s.permissions);
  const approve = useStore((s) => s.approve);
  const selectedSession = useStore((s) => s.selectedSession);
  const logsOpen = useStore((s) => s.logsOpen);
  const sessions = useStore((s) => s.sessions);
  const providers = useStore((s) => s.providers);
  const storeModel = useStore((s) => s.model);
  const agents = useStore((s) => s.agents);

  const current = permissions[0];
  if (!current) return null;
  if (selectedSession && logsOpen && current.sessionID === selectedSession) return null;

  const session = sessions.find((s) => s.id === current.sessionID);
  const agentName = session ? agentLabel(session) : 'An agent';
  const agentInfo = agents.find((a) => a.name === session?.agent);
  const modelId = agentInfo?.model?.modelID ?? session?.model?.id ?? storeModel?.modelID ?? null;
  const providerId = agentInfo?.model?.providerID ?? session?.model?.providerID ?? storeModel?.providerID ?? null;
  const provider = providers?.providers?.find((p) => p.id === providerId);
  const modelName = modelId ? (provider?.models?.[modelId]?.name ?? modelId) : null;

  return (
    <section className="os-approval-card os-approval-toast is-permission" data-testid="permission-toast" role="alertdialog" aria-label="Permission request">
      <div className="os-approval-head">
        <span className="os-approval-icon" aria-hidden="true">
          <Icon name="shield" size={15} />
        </span>
        <span className="os-approval-title">
          {agentName} needs PERMISSION: {current.permission}?
        </span>
        {modelName && <span className="os-approval-model">{modelName}</span>}
      </div>
      {current.patterns.length > 0 && (
        <div className="os-approval-patterns">
          {current.patterns.map((pattern, index) => (
            <code key={`${pattern}-${index}`}>{pattern}</code>
          ))}
        </div>
      )}
      <div className="os-approval-actions">
        <button
          type="button"
          className="os-button is-amber"
          data-testid="permission-allow"
          onClick={() => void approve(current.id, 'once')}
          aria-label="Allow once"
        >
          Allow once
        </button>
        <button
          type="button"
          className="os-button is-danger"
          data-testid="permission-deny"
          onClick={() => void approve(current.id, 'reject')}
          aria-label="Deny"
        >
          Deny
        </button>
        <button
          type="button"
          className="os-button"
          data-testid="permission-always"
          onClick={() => void approve(current.id, 'always')}
          aria-label="Always allow"
        >
          Always allow
        </button>
        <span className="os-approval-queue">
          QUEUE {permissions.length > 1 ? `1 / ${permissions.length}` : '1 / 1'}
        </span>
      </div>
    </section>
  );
}
