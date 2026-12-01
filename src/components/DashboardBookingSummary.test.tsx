import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DashboardBookingSummary from './DashboardBookingSummary';
import { DEFAULT_APP_SETTINGS } from '../services/residentCache';
import type { Booking } from '../types';
import { getReleasedStudentBookingWeek } from '../../shared/student-booking-schedule.js';
import { useBookingClock } from '../utils/useBookingClock';

describe('DashboardBookingSummary', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('shows past bookings without a shortcut to book them again', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-09-26T12:00:00Z'));

        render(
            <DashboardBookingSummary
                user={{ id: 'student-1', name: 'Student', roomNumber: '52-2' }}
                machines={[{ id: 'machine-1', name: 'Machine 1', status: 'available' }]}
                recentBookings={[{
                    id: 'old-booking',
                    machineId: 'machine-1',
                    studentId: 'student-1',
                    date: '2026-09-24',
                    startTime: '20:00',
                    endTime: '21:30',
                    weekId: '2026-W39',
                    createdAt: Date.now() - 2 * 24 * 60 * 60 * 1000,
                }]}
                recentBookingsLoading={false}
                settings={DEFAULT_APP_SETTINGS}
                now={new Date()}
                releasedWeekStart="2026-09-21"
                onBookingCancelled={vi.fn()}
            />
        );

        expect(screen.getByRole('heading', { name: 'Past Bookings' })).toBeInTheDocument();
        expect(screen.getByText(/Thursday, September 24, 2026/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /quick book/i })).not.toBeInTheDocument();
    });

    it('shows only the signed-in resident’s released week and switches at Saturday 16:00 Minsk time', () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-05T12:59:59.900Z'));

        const user = { id: 'student-1', name: 'Student', roomNumber: '52-2' };
        const booking = (date: string, weekId: string, studentId = user.id): Booking => ({
            id: `${studentId}-${date}`, machineId: 'machine-1', studentId, date, weekId,
            startTime: '21:00', endTime: '22:30', createdAt: Date.now(),
        });
        const cachedBookings = [
            booking('2026-12-05', '2026-W49'),
            booking('2026-12-08', '2026-W50', 'roommate'),
            booking('2026-12-12', '2026-W50'),
            booking('2026-12-19', '2026-W51'),
        ];

        function DashboardBookings() {
            const now = useBookingClock();
            return <DashboardBookingSummary
                user={user}
                machines={[]}
                recentBookings={cachedBookings}
                recentBookingsLoading={false}
                settings={DEFAULT_APP_SETTINGS}
                now={now}
                releasedWeekStart={getReleasedStudentBookingWeek(now).start}
                onBookingCancelled={vi.fn()}
            />;
        }

        render(<DashboardBookings />);
        expect(screen.getByText(/Saturday, December 5/)).toBeInTheDocument();
        expect(screen.queryByText(/Saturday, December 12/)).not.toBeInTheDocument();

        act(() => vi.advanceTimersByTime(100));

        expect(screen.getByText(/Saturday, December 12/)).toBeInTheDocument();
        expect(screen.queryByText(/Saturday, December 5/)).not.toBeInTheDocument();
        expect(screen.queryByText(/Tuesday, December 8/)).not.toBeInTheDocument();
        expect(screen.queryByText(/Saturday, December 19/)).not.toBeInTheDocument();
        expect(screen.queryByText(/Also upcoming/)).not.toBeInTheDocument();
    });
});
