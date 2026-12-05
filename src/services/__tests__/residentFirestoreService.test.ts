import { afterEach, expect, it, vi } from 'vitest';
import { clearResidentCacheByPrefix, getBookingsByDateCacheKey, writeResidentCache } from '../residentCache';
import { residentFirestoreService } from '../residentFirestoreService';

const { queryBookings } = vi.hoisted(() => ({ queryBookings: vi.fn() }));
vi.mock('../residentFirestoreRest', () => ({
    runFirestoreQueryDocuments: queryBookings,
    decodeFirestoreDocument: (booking: unknown) => booking,
}));

afterEach(() => clearResidentCacheByPrefix('bookings:'));

it('checks Firestore even when availability for the selected date is cached', async () => {
    const date = '2026-12-07';
    const cacheKey = getBookingsByDateCacheKey(date);
    writeResidentCache(cacheKey, []);
    const booking = { id: '2026-12-07_3_10-00', date, startTime: '10:00' };
    queryBookings.mockResolvedValue([booking]);

    await expect(residentFirestoreService.getBookingsForDate(date)).resolves.toEqual([booking]);
    expect(queryBookings).toHaveBeenCalledExactlyOnceWith({
        collectionId: 'bookings',
        filters: [{ fieldPath: 'date', op: 'EQUAL', value: { stringValue: date } }],
    });
});
