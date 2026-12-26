import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Dashboard from '../Dashboard';
import { bookingService } from '../../services/bookingService';
import { clearResidentCacheByPrefix, DEFAULT_APP_SETTINGS } from '../../services/residentCache';
import { residentSnapshotService } from '../../services/residentSnapshotService';

const { getSnapshot, subscribe, streams } = vi.hoisted(() => ({
    getSnapshot: vi.fn(),
    subscribe: vi.fn(),
    streams: new Map<string, (snapshot: unknown) => void>(),
}));

vi.mock('../../services/residentBootstrapService', () => ({ residentBootstrapService: { getSnapshot } }));
vi.mock('../../firebase', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
    collection: (_db: unknown, name: string) => name,
    doc: (_db: unknown, name: string, id: string) => `${name}/${id}`,
    where: (field: string, op: string, value: string) => `${field}${op}${value}`,
    query: (name: string, condition: string) => `${name}?${condition}`,
    onSnapshot: (key: string, _options: unknown, callback: (snapshot: unknown) => void) => {
        subscribe(key);
        streams.set(key, callback);
        return () => streams.delete(key);
    },
}));
vi.mock('../../components/DashboardFeedback', () => ({ default: () => null }));
vi.mock('../../components/DashboardEmailReminders', () => ({ default: () => null }));
vi.mock('../../components/DashboardPushReminders', () => ({ default: () => null }));

const weekIds = ['2026-W53', '2027-W1'];
const machine = { id: '1', name: 'Washer 1', status: 'available' };
const bootstrap = { machines: [machine], settings: DEFAULT_APP_SETTINGS, weekBookings: [], recentBookings: [], banners: [] };
const booking = {
    id: '2026-12-28_1_10-30', studentId: 'other', weekId: weekIds[0], date: '2026-12-28',
    startTime: '10:30', endTime: '12:00', machineId: '1', createdAt: 100,
};
const today = 'bookings?date==2026-12-28';
const emit = (key: string, records: unknown[], fromCache = false) => act(() => {
    streams.get(key)!({ metadata: { fromCache }, data: () => records[0], docs: records.map(record => ({ data: () => record })) });
});

beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-28T07:29:59.900Z'));
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('pointer: coarse') }));
    const user = { id: 'resident', name: 'Resident', roomNumber: '101' };
    bookingService.setCurrentUser(user);
    subscribe.mockClear();
    getSnapshot.mockReset().mockResolvedValue(bootstrap);
    await residentSnapshotService.getWarmSnapshot(weekIds, user.id, true);
});

afterEach(() => {
    streams.clear();
    clearResidentCacheByPrefix('');
    window.localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

const openDashboard = async () => {
    const dashboard = render(<MemoryRouter><Dashboard /></MemoryRouter>);
    await act(async () => { await vi.dynamicImportSettled(); });
    return dashboard;
};

describe('resident dashboard status', () => {
    it('applies server updates, ignores stale local events and ticks at the exact start of a slot', async () => {
        await openDashboard();
        expect([...streams.keys()]).toEqual(['machines', 'settings/config', today]);
        emit(today, [booking]);
        expect(screen.getByText('Ready to use')).toBeInTheDocument();
        act(() => vi.advanceTimersByTime(100));
        expect(screen.getByText('In Use')).toBeInTheDocument();

        emit(today, [], true);
        expect(screen.getByText('In Use')).toBeInTheDocument();
        emit(today, []);
        expect(screen.getByText('Ready to use')).toBeInTheDocument();
        emit('machines', [{ ...machine, status: 'maintenance' }]);
        expect(screen.getByText('Under Maintenance')).toBeInTheDocument();
        emit('settings/config', [{ forceCloseBookings: true }]);
        expect(screen.getByText('Bookings are currently closed')).toBeInTheDocument();
        emit('settings/config', [{ forceCloseBookings: false }]);
        expect(screen.getByText('Active')).toBeInTheDocument();
        expect(getSnapshot).toHaveBeenCalledOnce();
    });

    it('keeps live occupancy through a weekly refresh and updates the remaining count after cache expiry', async () => {
        await openDashboard();
        emit(today, [booking]);
        expect(screen.getByText('60')).toBeInTheDocument();
        getSnapshot.mockResolvedValue({ ...bootstrap, weekBookings: [{ ...booking, id: 'tomorrow', date: '2026-12-29' }] });
        await act(async () => vi.advanceTimersByTimeAsync(4 * 60_000));
        expect(getSnapshot).toHaveBeenCalledOnce();
        await act(async () => vi.advanceTimersByTimeAsync(2 * 60_000));
        expect(getSnapshot).toHaveBeenCalledTimes(2);
        expect(screen.getByText('59')).toBeInTheDocument();
        expect(screen.getByText('In Use')).toBeInTheDocument();
        expect(subscribe).toHaveBeenCalledTimes(3);
    });

    it('stops counting unbooked elapsed slots without changing full weekly capacity or restarting listeners', async () => {
        await openDashboard();
        expect(screen.getByText('61')).toBeInTheDocument();
        expect(screen.getByText('/ 62')).toBeInTheDocument();
        act(() => vi.advanceTimersByTime(100));
        expect(screen.getByText('60')).toBeInTheDocument();
        expect(screen.getByText('/ 62')).toBeInTheDocument();
        await act(async () => { window.dispatchEvent(new Event('focus')); });
        expect(subscribe).toHaveBeenCalledTimes(3);
        expect(getSnapshot).toHaveBeenCalledOnce();
    });

    it('stops hidden listeners and refreshes the correct day after a midnight rollover', async () => {
        const dashboard = await openDashboard();
        const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        act(() => { document.dispatchEvent(new Event('visibilitychange')); });
        expect(streams.size).toBe(0);
        await act(async () => vi.advanceTimersByTimeAsync(6 * 60_000));
        expect(getSnapshot).toHaveBeenCalledOnce();

        vi.setSystemTime(new Date('2026-12-28T21:00:01Z'));
        hidden.mockReturnValue(false);
        await act(async () => {
            document.dispatchEvent(new Event('visibilitychange'));
            await vi.dynamicImportSettled();
        });
        expect(streams.has(today)).toBe(false);
        expect(streams.has('bookings?date==2026-12-29')).toBe(true);
        expect(screen.getByText('Closed for today')).toBeInTheDocument();
        dashboard.unmount();
        expect(streams.size).toBe(0);
    });
});
