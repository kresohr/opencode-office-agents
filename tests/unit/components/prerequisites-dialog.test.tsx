import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PrerequisitesDialog } from '../../../src/ui/PrerequisitesDialog';
import type { PrerequisiteItem, PrerequisitesReport } from '../../../src/shared/types';

vi.mock('../../../src/lib/office', () => ({
  checkPrerequisites: vi.fn(),
  acknowledgePrerequisites: vi.fn(),
  openExternal: vi.fn(),
}));

import * as office from '../../../src/lib/office';

const npmItem: PrerequisiteItem = {
  id: 'npm',
  label: 'npm',
  required: true,
  installed: true,
  version: '10.8.2',
  detail: 'Found at /usr/local/bin/npm.',
  installUrl: 'https://nodejs.org/en/download',
  installLabel: 'Get npm',
};

const opencodeItem: PrerequisiteItem = {
  id: 'opencode',
  label: 'OpenCode',
  required: true,
  installed: false,
  detail: 'Not found on PATH.',
  installUrl: 'https://opencode.ai/docs',
  installLabel: 'Install OpenCode',
};

const slimItem: PrerequisiteItem = {
  id: 'oh-my-opencode-slim',
  label: 'oh-my-opencode-slim',
  required: false,
  installed: false,
  detail: 'Optional orchestration plugin.',
  installUrl: 'https://github.com/example/oh-my-opencode-slim',
  installLabel: 'Install plugin',
};

function makeReport(over: Partial<PrerequisitesReport> = {}): PrerequisitesReport {
  return {
    checkedAt: 1_700_000_000_000,
    items: [npmItem, opencodeItem, slimItem],
    allRequiredInstalled: false,
    acknowledged: true,
    ...over,
  };
}

function completeReport(): PrerequisitesReport {
  const items = [npmItem, { ...opencodeItem, installed: true, version: '1.4.0' }, slimItem];
  return { checkedAt: 2, items, allRequiredInstalled: true, acknowledged: true };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.mocked(office.checkPrerequisites).mockReset();
  vi.mocked(office.acknowledgePrerequisites).mockReset();
  vi.mocked(office.openExternal).mockReset();
  vi.mocked(office.openExternal).mockResolvedValue(true);
});

describe('PrerequisitesDialog', () => {
  it('is an accessible modal with a title and subtitle', () => {
    render(<PrerequisitesDialog report={makeReport()} onClose={() => {}} />);

    const dialog = screen.getByTestId('prerequisites-dialog');
    expect(dialog).toHaveAttribute('role', 'dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAccessibleName(/system check/i);
    expect(dialog).toHaveAccessibleDescription(/local tools/i);
  });

  it('renders installed and missing rows with badges, versions and details', () => {
    render(<PrerequisitesDialog report={makeReport()} onClose={() => {}} />);

    const npmRow = screen.getByTestId('prereq-row-npm');
    expect(within(npmRow).getByTestId('prereq-status-ok')).toHaveAttribute('aria-label', 'Installed');
    expect(within(npmRow).getByTestId('prereq-badge')).toHaveTextContent('Required');
    expect(within(npmRow).getByTestId('prereq-version')).toHaveTextContent('v10.8.2');
    expect(within(npmRow).getByTestId('prereq-detail')).toHaveTextContent('/usr/local/bin/npm');

    const opencodeRow = screen.getByTestId('prereq-row-opencode');
    expect(within(opencodeRow).getByTestId('prereq-status-missing')).toHaveAttribute(
      'aria-label',
      'Missing',
    );
    expect(within(opencodeRow).getByTestId('prereq-badge')).toHaveTextContent('Required');
    expect(within(opencodeRow).queryByTestId('prereq-version')).not.toBeInTheDocument();
    expect(within(opencodeRow).getByTestId('prereq-detail')).toHaveTextContent('Not found on PATH');

    const slimRow = screen.getByTestId('prereq-row-oh-my-opencode-slim');
    expect(within(slimRow).getByTestId('prereq-badge')).toHaveTextContent('Optional');
  });

  it('opens the install page in the browser', async () => {
    const user = userEvent.setup();
    render(<PrerequisitesDialog report={makeReport()} onClose={() => {}} />);

    await user.click(screen.getByTestId('prereq-install-npm'));

    await waitFor(() => expect(office.openExternal).toHaveBeenCalledWith(npmItem.installUrl));
  });

  it('re-checks the tools and reports the refreshed result', async () => {
    const next = completeReport();
    vi.mocked(office.checkPrerequisites).mockResolvedValue(next);
    const onReportChange = vi.fn();
    const user = userEvent.setup();
    render(
      <PrerequisitesDialog report={makeReport()} onClose={() => {}} onReportChange={onReportChange} />,
    );

    expect(screen.getByTestId('prereq-summary')).toHaveTextContent('1 of 3 tools found');
    await user.click(screen.getByTestId('prereq-recheck'));

    await waitFor(() => expect(office.checkPrerequisites).toHaveBeenCalledOnce());
    await waitFor(() => expect(onReportChange).toHaveBeenCalledWith(next));
    expect(screen.getByTestId('prereq-summary')).toHaveTextContent('2 of 3 tools found');
    expect(within(screen.getByTestId('prereq-row-opencode')).getByTestId('prereq-status-ok')).toBeInTheDocument();
  });

  it('shows a checking state while a re-check is running', async () => {
    const pending = deferred<PrerequisitesReport>();
    vi.mocked(office.checkPrerequisites).mockReturnValue(pending.promise);
    const user = userEvent.setup();
    render(<PrerequisitesDialog report={makeReport()} onClose={() => {}} />);

    await user.click(screen.getByTestId('prereq-recheck'));

    expect(screen.getByTestId('prereq-checking')).toHaveTextContent(/checking local tools/i);
    expect(screen.getByTestId('prereq-recheck')).toHaveTextContent('Checking…');
    expect(screen.getByTestId('prereq-recheck')).toBeDisabled();

    pending.resolve(completeReport());
    await waitFor(() => expect(screen.queryByTestId('prereq-checking')).not.toBeInTheDocument());
  });

  it('shows an error when the check fails', async () => {
    vi.mocked(office.checkPrerequisites).mockRejectedValue(new Error('Command timed out'));
    const user = userEvent.setup();
    render(<PrerequisitesDialog report={makeReport()} onClose={() => {}} />);

    await user.click(screen.getByTestId('prereq-recheck'));

    expect(await screen.findByTestId('prereq-error')).toHaveTextContent('Command timed out');
  });

  it('acknowledges and closes when Continue is pressed', async () => {
    const ack = completeReport();
    vi.mocked(office.acknowledgePrerequisites).mockResolvedValue(ack);
    const onClose = vi.fn();
    const onReportChange = vi.fn();
    const user = userEvent.setup();
    render(
      <PrerequisitesDialog
        report={completeReport()}
        onClose={onClose}
        onReportChange={onReportChange}
      />,
    );

    expect(screen.getByTestId('prereq-continue')).toHaveTextContent('Continue');
    await user.click(screen.getByTestId('prereq-continue'));

    await waitFor(() => expect(office.acknowledgePrerequisites).toHaveBeenCalledOnce());
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(onReportChange).toHaveBeenCalledWith(ack);
  });

  it('warns and labels the primary action "Continue anyway" when required tools are missing', () => {
    render(<PrerequisitesDialog report={makeReport()} onClose={() => {}} />);

    expect(screen.getByTestId('prereq-warning')).toHaveTextContent(/may not work/i);
    expect(screen.getByTestId('prereq-continue')).toHaveTextContent('Continue anyway');
    expect(screen.getByTestId('prereq-continue')).toHaveAttribute('aria-label', 'Continue anyway');
  });

  it('shows a loading state while the first report is pending', () => {
    render(<PrerequisitesDialog report={null} onClose={() => {}} />);

    expect(screen.getByTestId('prereq-loading')).toHaveTextContent(/checking local tools/i);
    expect(screen.getByTestId('prereq-continue')).toBeDisabled();
  });

  it('closes on Escape, the X button and the backdrop', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    render(<PrerequisitesDialog report={makeReport()} onClose={onClose} />);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId('prereq-close'));
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.mouseDown(screen.getByTestId('prerequisites-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});
