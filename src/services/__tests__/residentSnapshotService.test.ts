import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_SETTINGS, clearResidentCacheByPrefix } from '../residentCache';
import { recordBookingChange } from '../residentBookingCache';
import { residentSnapshotService } from '../residentSnapshotService';

const { getSnapshot, firestore } = vi.hoisted(() => ({
    getSnapshot: vi.fn(),
    firestore: {
        getSettings: vi.fn(),
        getMachines: vi.fn(),
        getBookingsForWeekIds: vi.fn(),
        getBanners: vi.fn(),
    },
}));

vi.mock('../residentBootstrapService', () => ({ residentBootstrapService: { getSnapshot } }));
vi.mock('../residentFirestoreService', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../residentFirestoreService')>();
    return {
        ...actual,
        residentFirestoreService: { ...actual.residentFirestoreService, ...firestore },
    };
});

const weekIds = ['2026-W45', '2026-W46'];
const snapshot = { settings: DEFAULT_APP_SETTINGS, machines: [], weekBookings: [], banners: [] };

const booking = {
    id: '2026-11-09_1_10-30', studentId: 'student', weekId: weekIds[1], date: '2026-11-09',
    startTime: '10:30', endTime: '12:00', machineId: '1', createdAt: 123,
};

beforeEach(() => {
    vi.resetAllMocks();
    clearResidentCacheByPrefix('');
});

describe('resident dashboard data loading', () => {
    it('shares the bootstrap request and skips fallback reads when it succeeds', async () => {
        getSnapshot.mockResolvedValue(snapshot);

        await expect(Promise.all([
            residentSnapshotService.getDashboardSnapshot(weekIds),
            residentSnapshotService.getDashboardSnapshot(weekIds),
        ])).resolves.toEqual([snapshot, snapshot]);

        expect(getSnapshot).toHaveBeenCalledTimes(1);
        expect(firestore.getSettings).not.toHaveBeenCalled();
        expect(firestore.getMachines).not.toHaveBeenCalled();
        expect(firestore.getBookingsForWeekIds).not.toHaveBeenCalled();
        expect(firestore.getBanners).not.toHaveBeenCalled();
    });

    it('keeps a confirmation when an earlier warmup finishes late', async () => {
        getSnapshot.mockResolvedValue({ ...snapshot, recentBookings: [] });
        const pending = residentSnapshotService.getWarmSnapshot(weekIds, booking.studentId, true);
        recordBookingChange('create', booking);

        await expect(pending).resolves.toMatchObject({ weekBookings: [booking], recentBookings: [booking] });
        expect(residentSnapshotService.getCachedBookingSnapshot(weekIds)?.weekBookings).toEqual([booking]);
        expect(residentSnapshotService.getCachedWarmSnapshot(weekIds, booking.studentId, true)?.recentBookings).toEqual([booking]);
        expect(getSnapshot).toHaveBeenCalledOnce();
    });

    it('ignores a stale cancelled booking but preserves a new occupant of the same slot', async () => {
        const replacement = { ...booking, studentId: 'roommate', createdAt: booking.createdAt + 1 };
        recordBookingChange('cancel', booking);
        getSnapshot.mockResolvedValueOnce({ ...snapshot, weekBookings: [booking], recentBookings: [booking] });
        await expect(residentSnapshotService.getWarmSnapshot(weekIds, booking.studentId, true))
            .resolves.toMatchObject({ weekBookings: [], recentBookings: [] });

        getSnapshot.mockResolvedValueOnce({ ...snapshot, weekBookings: [replacement], recentBookings: [replacement] });
        await expect(residentSnapshotService.getWarmSnapshot(weekIds, replacement.studentId, true))
            .resolves.toMatchObject({ weekBookings: [replacement], recentBookings: [replacement] });
    });

    it('loads the same dashboard data directly when bootstrap fails', async () => {
        getSnapshot.mockRejectedValue(new Error('Bootstrap unavailable'));
        firestore.getSettings.mockResolvedValue(snapshot.settings);
        firestore.getMachines.mockResolvedValue(snapshot.machines);
        firestore.getBookingsForWeekIds.mockResolvedValue(snapshot.weekBookings);
        firestore.getBanners.mockResolvedValue(snapshot.banners);

        const load = residentSnapshotService.getDashboardSnapshot(weekIds);
        expect(firestore.getBookingsForWeekIds).not.toHaveBeenCalled();

        await expect(load).resolves.toMatchObject(snapshot);
        expect(firestore.getBookingsForWeekIds).toHaveBeenCalledExactlyOnceWith(weekIds);
        expect(residentSnapshotService.getCachedDashboardSnapshot(weekIds)).toMatchObject(snapshot);
    });
});
