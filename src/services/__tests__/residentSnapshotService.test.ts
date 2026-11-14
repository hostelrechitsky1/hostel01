import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_SETTINGS, clearResidentCacheByPrefix } from '../residentCache';
import { residentSnapshotService } from '../residentSnapshotService';

const { getSnapshot, firestore } = vi.hoisted(() => ({
    getSnapshot: vi.fn(),
    firestore: {
        getSettings: vi.fn(),
        getMachines: vi.fn(),
        getBookingsForWeekIds: vi.fn(),
        getBanners: vi.fn(),
        getCachedSettings: vi.fn(),
        getCachedMachines: vi.fn(),
        getCachedBookingsForWeekIds: vi.fn(),
        getCachedBanners: vi.fn(),
    },
}));

vi.mock('../residentBootstrapService', () => ({ residentBootstrapService: { getSnapshot } }));
vi.mock('../residentFirestoreService', async () => ({
    DEFAULT_APP_SETTINGS: (await import('../residentCache')).DEFAULT_APP_SETTINGS,
    residentFirestoreService: firestore,
}));

const weekIds = ['2026-W45', '2026-W46'];
const snapshot = { settings: DEFAULT_APP_SETTINGS, machines: [], weekBookings: [], banners: [] };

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
