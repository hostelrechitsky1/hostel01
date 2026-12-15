import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import InstallAppControl from './InstallAppControl';
import { resetPwaInstallStateForTests } from '../utils/pwaInstall';

describe('InstallAppControl', () => {
  const originalUserAgent = navigator.userAgent;

  beforeEach(() => {
    window.localStorage.clear();
    resetPwaInstallStateForTests();
    vi.useFakeTimers();
    Object.assign(HTMLDialogElement.prototype, {
      showModal(this: HTMLDialogElement) { this.open = true; },
      close(this: HTMLDialogElement) { this.open = false; },
    });
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Object.defineProperty(navigator, 'userAgent', { value: originalUserAgent, configurable: true });
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
    Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
    resetPwaInstallStateForTests();
  });

  it('shows the first-time install hint once and remembers dismissal', () => {
    const first = render(<InstallAppControl language="en" variant="header" showFirstTimeHint />);
    act(() => {
      vi.advanceTimersByTime(700);
    });

    expect(screen.getByRole('region', { name: 'Install HostelOne' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    expect(screen.queryByRole('region', { name: 'Install HostelOne' })).not.toBeInTheDocument();
    expect(window.localStorage.getItem('hostel_install_hint_seen_v1')).toBe('1');
    first.unmount();

    render(<InstallAppControl language="en" variant="header" showFirstTimeHint />);
    act(() => {
      vi.advanceTimersByTime(700);
    });
    expect(screen.queryByRole('region', { name: 'Install HostelOne' })).not.toBeInTheDocument();
  });

  it('triggers the native browser install prompt on Android when beforeinstallprompt fired', async () => {
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/126.0 Mobile Safari/537.36',
      configurable: true,
    });

    render(<InstallAppControl language="en" variant="header" />);

    const promptMock = vi.fn().mockResolvedValue(undefined);
    const installEvent = new Event('beforeinstallprompt') as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
    };
    installEvent.prompt = promptMock;
    installEvent.userChoice = Promise.resolve({ outcome: 'accepted' });

    act(() => {
      window.dispatchEvent(installEvent);
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Install HostelOne app' }));
      await Promise.resolve();
    });

    expect(promptMock).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('opens iOS Safari Home Screen steps and warns inside Telegram/WhatsApp in-app browsers', () => {
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Telegram/10.0',
      configurable: true,
    });

    render(<InstallAppControl language="en" variant="header" />);
    fireEvent.click(screen.getByRole('button', { name: 'Install HostelOne app' }));

    const dialog = screen.getByRole('dialog', { name: 'Add HostelOne to Home Screen' });
    expect(dialog).toBeVisible();
    expect(screen.getByText('Open in Safari or Chrome first')).toBeInTheDocument();
    expect(screen.getByText('How to install on iPhone / iPad')).toBeInTheDocument();
    expect(screen.getByText(/Add to Home Screen/)).toBeInTheDocument();
  });

  it('hides the install button when launched in standalone mode', () => {
    vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
      matches: query === '(display-mode: standalone)',
    })));

    const { container } = render(<InstallAppControl language="en" variant="header" showFirstTimeHint />);
    expect(container).toBeEmptyDOMElement();
  });
});
