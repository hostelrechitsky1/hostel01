import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DashboardPushReminders from './DashboardPushReminders';

const student = { id: 'push-student-1', name: 'Ayon Silva', roomNumber: '52-2', pin: '123' };
const unsubscribeDevice = vi.fn().mockResolvedValue(true);

describe('DashboardPushReminders', () => {
  const originalUserAgent = navigator.userAgent;

  beforeEach(() => {
    window.sessionStorage.clear();
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
    vi.stubGlobal('Notification', { permission: 'default', requestPermission: vi.fn().mockResolvedValue('granted') });
    vi.stubGlobal('PushManager', function PushManager() {});
    Object.defineProperty(navigator, 'serviceWorker', {
      value: {
        getRegistration: vi.fn().mockResolvedValue({
          pushManager: {
            getSubscription: vi.fn().mockResolvedValue({
              endpoint: 'https://push.example.com/device-1',
              toJSON: () => ({ endpoint: 'https://push.example.com/device-1', keys: { p256dh: 'p', auth: 'a' } }),
              unsubscribe: unsubscribeDevice,
            }),
          },
        }),
      },
      configurable: true,
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    Object.defineProperty(navigator, 'userAgent', { value: originalUserAgent, configurable: true });
  });

  it('prompts iPhone browser users to add HostelOne to Home Screen first', async () => {
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      configurable: true,
    });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ configured: true, vapidPublicKey: 'pub-1', enabled: false, deviceSubscribed: false, deviceCount: 0 }),
    }));

    const onOpenInstallGuide = vi.fn();
    render(<DashboardPushReminders student={student} language="en" onOpenInstallGuide={onOpenInstallGuide} />);

    expect(await screen.findByText('Add to Home Screen to enable alerts')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'How to add to Home Screen' }));
    expect(onOpenInstallGuide).toHaveBeenCalledOnce();
  });

  it('shows active controls with Send test and Turn off when subscribed', async () => {
    Object.defineProperty(navigator, 'userAgent', {
      value: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/126.0 Mobile Safari/537.36',
      configurable: true,
    });

    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ configured: true, vapidPublicKey: 'pub-1', enabled: true, deviceSubscribed: true, deviceCount: 1 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: true, sent: 1 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ configured: true, vapidPublicKey: 'pub-1', enabled: false, deviceSubscribed: false, deviceCount: 0 }),
      });
    vi.stubGlobal('fetch', fetchMock);

    render(<DashboardPushReminders student={student} language="en" onOpenInstallGuide={vi.fn()} />);
    expect(await screen.findByText('Push alerts are on')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Send test' }));
    expect(await screen.findByText('Test alert sent!')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(await screen.findByRole('button', { name: 'Turn on push alerts' })).toBeInTheDocument();
    expect(unsubscribeDevice).not.toHaveBeenCalled();
  });

  it('renders nothing when backend VAPID keys are not configured', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ configured: false, vapidPublicKey: '', enabled: false, deviceSubscribed: false, deviceCount: 0 }),
    }));

    const { container } = render(
      <DashboardPushReminders student={student} language="en" onOpenInstallGuide={vi.fn()} />,
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container).toBeEmptyDOMElement();
  });
});
