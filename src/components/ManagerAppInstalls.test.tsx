import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ManagerAppInstalls from './ManagerAppInstalls';

const students = [
  { id: 's-1', name: 'Ayon Silva', roomNumber: '52-2', pin: '123' },
  { id: 's-2', name: 'Ivan Petrov', roomNumber: '101', pin: '456' },
];

describe('ManagerAppInstalls', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('lists downloaded count and resident names, and filters by search query', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        installs: [
          { studentId: 's-1', platform: 'ios', installedAt: Date.parse('2026-12-15T10:00:00Z'), pushEnabled: true },
          { studentId: 's-2', platform: 'android', installedAt: Date.parse('2026-12-14T10:00:00Z'), pushEnabled: false },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<ManagerAppInstalls students={students} getManagerIdentity={async () => ({
      email: 'manager@example.com', token: 'firebase-token',
    })} />);

    expect(await screen.findByText('2 downloaded')).toBeInTheDocument();
    expect(screen.getByText('1 push on')).toBeInTheDocument();
    expect(screen.getByText('Ayon Silva')).toBeInTheDocument();
    expect(screen.getByText('Ivan Petrov')).toBeInTheDocument();
    expect(screen.getByText('iPhone / iPad')).toBeInTheDocument();
    expect(screen.getByText('Android')).toBeInTheDocument();
    expect(screen.getByText('Push on')).toBeInTheDocument();
    expect(screen.getByText('Installed')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/.netlify/functions/manager-app-installs', {
      headers: { Authorization: 'Bearer firebase-token', 'X-Manager-Email': 'manager@example.com' },
      signal: expect.any(AbortSignal),
    });

    fireEvent.change(screen.getByRole('textbox', { name: 'Search app downloads' }), {
      target: { value: 'Ayon' },
    });

    expect(screen.getByText('Ayon Silva')).toBeInTheDocument();
    expect(screen.queryByText('Ivan Petrov')).not.toBeInTheDocument();
  });

  it('shows the Google verification prompt without fetching when unverified', () => {
    const fetchMock = vi.fn();
    const onVerify = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <ManagerAppInstalls
        students={students}
        getManagerIdentity={async () => null}
        verified={false}
        onVerify={onVerify}
      />,
    );

    expect(screen.getByText('Verify with Google to see residents who installed HostelOne.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Verify with Google' }));
    expect(onVerify).toHaveBeenCalledOnce();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
