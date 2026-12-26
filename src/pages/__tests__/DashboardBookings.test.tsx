import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Dashboard from '../Dashboard';
import BookingFlow from '../BookingFlow';
import WeeklySlots from '../WeeklySlots';
import { bookingService } from '../../services/bookingService';
import { residentFirestoreService } from '../../services/residentFirestoreService';
import { residentSnapshotService } from '../../services/residentSnapshotService';
import { clearResidentCacheByPrefix, DEFAULT_APP_SETTINGS, getBookingsByWeeksCacheKey, writeResidentCache } from '../../services/residentCache';
import type { Booking } from '../../types';

vi.mock('react-confetti', () => ({ default: () => null }));
vi.mock('../../services/residentLiveService', () => ({
    residentLiveService: {
        subscribeToMachines: () => () => {},
        subscribeToSettings: () => () => {},
        subscribeToBookingsForDate: () => () => {},
        subscribeToBookingsForWeekIds: () => () => {},
    },
}));
vi.mock('../../components/DashboardFeedback', () => ({ default: () => null }));
vi.mock('../../components/DashboardEmailReminders', () => ({ default: () => null }));
vi.mock('../../components/DashboardPushReminders', () => ({ default: () => null }));

const user = { id: 'resident', name: 'Resident', roomNumber: '101' };
const weekIds = ['2026-W52', '2026-W53'];
const confirmed: Booking = {
    id: '2026-12-28_1_10-30', studentId: user.id, weekId: weekIds[1], date: '2026-12-28',
    startTime: '10:30', endTime: '12:00', machineId: '1', createdAt: Date.parse('2026-12-26T13:05:01Z'),
};
const bootstrap = {
    settings: DEFAULT_APP_SETTINGS, machines: [{ id: '1', name: 'Washer 1', status: 'available' }],
    weekBookings: [], recentBookings: [], banners: [],
};
const request = vi.fn();

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-26T13:05:00Z'));
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('pointer: coarse') }));
    vi.stubGlobal('fetch', request.mockReset());
    bookingService.setCurrentUser(user);
});

afterEach(() => {
    clearResidentCacheByPrefix('');
    window.localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

const openDashboard = () => render(
    <MemoryRouter>
        <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/book" element={<BookingFlow />} />
            <Route path="/weekly-slots" element={<WeeklySlots />} />
        </Routes>
    </MemoryRouter>
);

describe('dashboard after booking', () => {
    it.each(['Book Now', 'Weekly Slots'])('shows the slot booked via %s and keeps it cancelled on return', async (page) => {
        request.mockResolvedValueOnce(Response.json(bootstrap));
        await residentSnapshotService.getWarmSnapshot(weekIds, user.id, true);
        const refreshDate = vi.spyOn(residentFirestoreService, 'getBookingsForDate').mockResolvedValue([]);
        const dashboard = openDashboard();
        expect(await screen.findByText('No upcoming bookings.')).toBeInTheDocument();
        request.mockResolvedValueOnce(Response.json({ success: true, booking: confirmed }));

        if (page === 'Book Now') {
            fireEvent.click(screen.getByRole('button', { name: 'Book Now' }));
            fireEvent.click(await screen.findByRole('button', { name: /10:30 Open/ }));
            fireEvent.click(screen.getByRole('button', { name: 'Washer 1' }));
            fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
            expect(await screen.findByText('Booking Confirmed!')).toBeInTheDocument();
        } else {
            fireEvent.click(screen.getByRole('button', { name: /Open weekly/ }));
            fireEvent.click(await screen.findByRole('button', { name: /Mon\s*28/ }));
            fireEvent.click(screen.getAllByRole('button', { name: /Free\s*Book/ })[1]);
            expect(await screen.findByText('Booked by you')).toBeInTheDocument();
        }
        expect(JSON.parse(request.mock.calls[1][1].body)).toMatchObject({
            date: confirmed.date, startTime: confirmed.startTime, studentId: user.id,
        });
        expect(refreshDate).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'Back' }));
        expect(await screen.findByRole('button', { name: 'Booked' })).toBeInTheDocument();
        expect(await screen.findByText('10:30')).toBeInTheDocument();
        expect(screen.queryByText(/Also upcoming/)).not.toBeInTheDocument();
        expect(request).toHaveBeenCalledTimes(2);

        request.mockResolvedValueOnce(Response.json({ success: true, bookingId: confirmed.id }));
        fireEvent.click(screen.getByRole('button', { name: 'Cancel Booking' }));
        fireEvent.click(screen.getAllByRole('button', { name: 'Cancel Booking' })[1]);
        expect(await screen.findByRole('button', { name: 'Book Now' })).toBeInTheDocument();
        expect(JSON.parse(request.mock.calls[2][1].body)).toMatchObject({
            bookingId: confirmed.id, createdAt: confirmed.createdAt,
        });
        dashboard.unmount();

        openDashboard();
        expect(await screen.findByText('No upcoming bookings.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Book Now' })).toBeInTheDocument();
        expect(request).toHaveBeenCalledTimes(3);
    });

    it('updates the dashboard when the resident goes back before confirmation arrives', async () => {
        request.mockResolvedValueOnce(Response.json(bootstrap));
        await residentSnapshotService.getWarmSnapshot(weekIds, user.id, true);
        let finishBooking!: (response: Response) => void;
        request.mockReturnValueOnce(new Promise<Response>(resolve => { finishBooking = resolve; }));

        openDashboard();
        fireEvent.click(screen.getByRole('button', { name: /Open weekly/ }));
        fireEvent.click(await screen.findByRole('button', { name: /Mon\s*28/ }));
        fireEvent.click(screen.getAllByRole('button', { name: /Free\s*Book/ })[1]);
        fireEvent.click(screen.getByRole('button', { name: 'Back' }));
        expect(await screen.findByText('No upcoming bookings.')).toBeInTheDocument();

        finishBooking(Response.json({ success: true, booking: confirmed }));
        expect(await screen.findByText('10:30')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Booked' })).toBeInTheDocument();
        expect(request).toHaveBeenCalledTimes(2);
    });

    it('uses live weekly slots when the saved resident history is empty', async () => {
        request.mockResolvedValueOnce(Response.json(bootstrap));
        await residentSnapshotService.getWarmSnapshot(weekIds, user.id, true);
        residentSnapshotService.getCachedDashboardSnapshot(weekIds);
        writeResidentCache(getBookingsByWeeksCacheKey(weekIds), [confirmed]);

        openDashboard();
        expect(await screen.findByText('10:30')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Booked' })).toBeInTheDocument();
        expect(request).toHaveBeenCalledTimes(1);
    });

    it('discards a stale personal booking when the slot now belongs to a roommate', async () => {
        const replacement = { ...confirmed, studentId: 'roommate', createdAt: confirmed.createdAt + 1 };
        request.mockResolvedValueOnce(Response.json({ ...bootstrap, recentBookings: [confirmed], weekBookings: [replacement] }));
        await residentSnapshotService.getWarmSnapshot(weekIds, user.id, true);

        openDashboard();
        expect(await screen.findByText('No upcoming bookings.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Book Now' })).toBeInTheDocument();
    });

    it('uses the resident booking when the shared weekly list is stale', async () => {
        request.mockResolvedValueOnce(Response.json({ ...bootstrap, recentBookings: [confirmed] }));
        await residentSnapshotService.getWarmSnapshot(weekIds, user.id, true);

        openDashboard();
        expect(await screen.findByText('10:30')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Booked' })).toBeInTheDocument();
    });
});
