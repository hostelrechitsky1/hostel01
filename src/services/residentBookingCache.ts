import { getVipWeeks } from '../../shared/vip-recurring.js';
import type { Booking } from '../types';
import {
    CACHE_MAX_AGE_MS,
    getBookingsByDateCacheKey,
    getBookingsByWeeksCacheKey,
    getStudentBookingsCacheKey,
    readResidentCache,
    sortBookingsChronologically,
    sortStudentBookingsByRecent,
    writeResidentCache,
} from './residentCache';

// A shared bootstrap response can predate a successful write by up to the
// CDN's 60s max age + 300s stale-while-revalidate window.
const CHANGE_TTL_MS = 6 * 60 * 1000;
const CHANGE_KEY = 'bookings:confirmed-changes';

type BookingChange = {
    action: 'create' | 'cancel';
    booking: Booking;
    savedAt: number;
};

const listeners = new Set<() => void>();

export const subscribeToBookingChanges = (listener: () => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

const getChanges = () => {
    const changes = readResidentCache<BookingChange[]>(CHANGE_KEY, CHANGE_TTL_MS) ?? [];
    const now = Date.now();
    return changes.filter(change => now - change.savedAt <= CHANGE_TTL_MS);
};

export const applyBookingChanges = (bookings: Booking[], matches: (booking: Booking) => boolean) => {
    let result = bookings;
    for (const { action, booking } of getChanges()) {
        if (!matches(booking)) continue;
        if (action === 'cancel') {
            // Slot IDs are reused. Never delete a later reservation for the same slot.
            result = result.filter(item => item.id !== booking.id
                || item.studentId !== booking.studentId || item.createdAt !== booking.createdAt);
            continue;
        }

        const conflicts = (item: Booking) => item.id === booking.id
            || (item.studentId === booking.studentId && item.weekId === booking.weekId);
        if (result.some(item => conflicts(item) && item.createdAt > booking.createdAt)) continue;
        result = [...result.filter(item => !conflicts(item)), booking];
    }
    return result;
};

export const reconcileWeekBookings = (bookings: Booking[], weekIds: string[]) => (
    sortBookingsChronologically(applyBookingChanges(bookings, booking => weekIds.includes(booking.weekId)))
);

export const reconcileStudentBookings = (bookings: Booking[], studentId: string) => (
    sortStudentBookingsByRecent(applyBookingChanges(bookings, booking => booking.studentId === studentId), 12)
);

export const recordBookingChange = (action: BookingChange['action'], booking: Booking) => {
    const changes = getChanges().filter(change => change.booking.id !== booking.id);
    writeResidentCache(CHANGE_KEY, [...changes, { action, booking, savedAt: Date.now() }]);

    // Only update complete lists. An uncached week or history still needs its normal load.
    const weekIds = getVipWeeks().map(week => week.weekId);
    const weekKey = getBookingsByWeeksCacheKey(weekIds);
    const weeks = readResidentCache<Booking[]>(weekKey, CACHE_MAX_AGE_MS.bookingsByWeek);
    if (weeks) writeResidentCache(weekKey, reconcileWeekBookings(weeks, weekIds));

    const studentKey = getStudentBookingsCacheKey(booking.studentId, 12);
    const recent = readResidentCache<Booking[]>(studentKey, CACHE_MAX_AGE_MS.recentStudentBookings);
    if (recent) writeResidentCache(studentKey, reconcileStudentBookings(recent, booking.studentId));

    const dateKey = getBookingsByDateCacheKey(booking.date);
    const day = readResidentCache<Booking[]>(dateKey, CACHE_MAX_AGE_MS.bookingsByWeek);
    if (day) {
        writeResidentCache(dateKey, sortBookingsChronologically(applyBookingChanges(day, item => item.date === booking.date)));
    }

    listeners.forEach(listener => listener());
};
