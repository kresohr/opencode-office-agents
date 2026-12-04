import { useEffect, useState } from 'react';
import { getUsage, type UsageProvider, type UsageResult } from '../lib/office';
import { batteryBars, type BatteryLevel } from '../lib/usage';
import '../styles/usage-battery.css';

const PROVIDERS: ReadonlyArray<{ id: UsageProvider; label: string }> = [
  { id: 'opencode-go', label: 'OpenCode Go' },
  { id: 'opencode-zen', label: 'OpenCode Zen' },
  { id: 'opencode', label: 'OpenCode' },
];

const STORAGE_KEY = 'office.usage.provider';
const POLL_MS = 120_000;

const LEVEL_COLORS: Record<BatteryLevel, string> = {
  0: '#3a3f4b',
  1: '#ff5f56',
  2: '#ffb347',
  3: '#7cff9b',
};

function initialProvider(): UsageProvider {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'opencode' || saved === 'opencode-go' || saved === 'opencode-zen') return saved;
  } catch {
    /* localStorage can be unavailable in tests */
  }
  return 'opencode-go';
}

interface UsageBatteryProps {
  testId?: string;
}

export function UsageBattery({ testId = 'usage-battery' }: UsageBatteryProps = {}) {
  const [provider, setProvider] = useState<UsageProvider>(initialProvider);
  const [result, setResult] = useState<UsageResult | null>(null);

  useEffect(() => {
    let alive = true;

    const fail = (err: unknown) => {
      if (!alive) return;
      setResult({
        provider,
        available: false,
        remainingPercent: null,
        usedPercent: null,
        detail: err instanceof Error ? err.message : 'Usage lookup failed',
        updatedAt: Date.now(),
      });
    };

    const load = () => {
      try {
        void getUsage(provider)
          .then((next) => {
            if (alive) setResult(next);
          })
          .catch(fail);
      } catch (err) {
        fail(err);
      }
    };

    load();
    const timer = window.setInterval(load, POLL_MS);
    window.addEventListener('focus', load);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', load);
    };
  }, [provider]);

  const label = PROVIDERS.find((entry) => entry.id === provider)?.label ?? 'OpenCode Go';
  const level = batteryBars(result?.remainingPercent ?? null);
  const percent =
    result?.available && result.remainingPercent != null
      ? `${Math.round(result.remainingPercent)}%`
      : '—';
  const nextProvider =
    PROVIDERS[(PROVIDERS.findIndex((entry) => entry.id === provider) + 1) % PROVIDERS.length];
  const title = result?.available
    ? `${label}: ${percent} remaining${result.detail ? ` · ${result.detail}` : ''}`
    : `${label}: ${result?.detail ?? 'loading usage…'}`;

  const cycle = () => {
    const next = nextProvider;
    setProvider(next.id);
    try {
      localStorage.setItem(STORAGE_KEY, next.id);
    } catch {
      /* ignore */
    }
  };

  return (
    <button
      type="button"
      className="usage-battery"
      data-testid={testId}
      data-provider={provider}
      data-level={level}
      data-remaining={result?.remainingPercent ?? ''}
      onClick={cycle}
      aria-label={`${title}. Click to show ${nextProvider.label}.`}
      title={`${title} · Click to show ${nextProvider.label}`}
    >
      <svg width="27" height="15" viewBox="0 0 27 15" aria-hidden="true">
        <rect x="0.5" y="0.5" width="22" height="14" fill="#14161a" stroke="#f4e9d0" />
        <rect x="23" y="4" width="3" height="7" fill="#f4e9d0" />
        {[0, 1, 2].map((index) => (
          <rect
            key={index}
            x={3 + index * 6}
            y={3}
            width="4"
            height="9"
            fill={index < level ? LEVEL_COLORS[level] : '#2c3140'}
          />
        ))}
      </svg>
      <span className="usage-battery-pct">{percent}</span>
    </button>
  );
}
