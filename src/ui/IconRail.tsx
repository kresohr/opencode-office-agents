import { Icon, type IconName } from './Icon';

export type RailView = 'room' | 'sessions' | 'agents' | 'files' | 'skills' | 'settings';

interface Props {
  active: RailView;
  onSelect: (view: RailView) => void;
}

const PRIMARY: Array<{ id: RailView; label: string; icon: IconName }> = [
  { id: 'room', label: 'Room', icon: 'room' },
  { id: 'sessions', label: 'Sessions', icon: 'sessions' },
  { id: 'agents', label: 'Agents', icon: 'agents' },
  { id: 'files', label: 'Files', icon: 'files' },
  { id: 'skills', label: 'Skills', icon: 'sparkles' },
];

export function IconRail({ active, onSelect }: Props) {
  return (
    <nav className="os-rail" aria-label="Primary">
      <div className="os-rail-group">
        {PRIMARY.map((item) => (
          <RailButton
            key={item.id}
            item={item}
            active={active === item.id}
            onSelect={onSelect}
          />
        ))}
      </div>
      <div className="os-rail-spacer" />
      <RailButton
        item={{ id: 'settings', label: 'Settings', icon: 'settings' }}
        active={active === 'settings'}
        onSelect={onSelect}
      />
    </nav>
  );
}

function RailButton({
  item,
  active,
  onSelect,
}: {
  item: { id: RailView; label: string; icon: IconName };
  active: boolean;
  onSelect: (view: RailView) => void;
}) {
  return (
    <button
      type="button"
      className={`os-rail-btn${active ? ' is-active' : ''}`}
      aria-current={active ? 'page' : undefined}
      aria-label={item.label}
      title={item.label}
      data-rail-view={item.id}
      onClick={() => onSelect(item.id)}
    >
      <Icon name={item.icon} size={18} />
      <span>{item.label}</span>
    </button>
  );
}
