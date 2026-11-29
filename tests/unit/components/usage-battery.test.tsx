import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../../src/lib/office', () => ({
  getUsage: vi.fn(),
}));

import * as office from '../../../src/lib/office';
import { UsageBattery } from '../../../src/ui/UsageBattery';

const GO_USAGE = {
  provider: 'opencode-go' as const,
  available: true,
  remainingPercent: 83,
  usedPercent: 17,
  detail: 'Rolling 17% · Weekly 13% · Monthly 6%',
  updatedAt: Date.now(),
};

beforeEach(() => {
  localStorage.clear();
  vi.mocked(office.getUsage).mockReset();
  vi.mocked(office.getUsage).mockResolvedValue(GO_USAGE);
});

describe('UsageBattery', () => {
  it('shows the remaining allowance and full bars above 60%', async () => {
    render(<UsageBattery />);
    const battery = await screen.findByTestId('usage-battery');
    await waitFor(() => expect(battery).toHaveAttribute('data-level', '3'));
    expect(battery).toHaveTextContent('83%');
    expect(battery).toHaveAttribute('data-provider', 'opencode-go');
  });

  it('cycles providers on click and persists the choice', async () => {
    render(<UsageBattery />);
    const battery = await screen.findByTestId('usage-battery');
    fireEvent.click(battery);
    await waitFor(() => expect(battery).toHaveAttribute('data-provider', 'opencode-zen'));
    expect(localStorage.getItem('office.usage.provider')).toBe('opencode-zen');
    expect(office.getUsage).toHaveBeenCalledWith('opencode-zen');
  });

  it('renders empty bars and a dash when the provider has no API', async () => {
    vi.mocked(office.getUsage).mockResolvedValue({
      provider: 'opencode',
      available: false,
      remainingPercent: null,
      usedPercent: null,
      detail: 'No quota API for the free tier',
      updatedAt: Date.now(),
    });
    render(<UsageBattery />);
    const battery = await screen.findByTestId('usage-battery');
    await waitFor(() => expect(battery).toHaveAttribute('data-level', '0'));
    expect(battery).toHaveTextContent('—');
  });
});
