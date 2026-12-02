import { describe, expect, it } from 'vitest';
import type { Booking, Machine } from '../../types';
import { getMachineOperatingState } from '../machineStatus';

const machine: Machine = { id: '1', name: 'Machine 1', status: 'available' };

const createBooking = (overrides: Partial<Booking>): Booking => ({
    id: 'booking-1',
    machineId: '1',
    studentId: 'student-1',
    date: '2026-05-05',
    startTime: '21:00',
    endTime: '22:30',
    weekId: '2026-W19',
    createdAt: 0,
    ...overrides,
});

describe('getMachineOperatingState', () => {
    it('marks a machine closed at midnight in Belarus time', () => {
        expect(getMachineOperatingState({
            machine,
            bookings: [],
            maintenanceDay: 3,
            now: new Date('2026-05-07T21:00:00.000Z'),
        })).toBe('closed');
    });

    it('ends Wednesday maintenance at 20:00 and keeps the machine available until close', () => {
        const input = { machine, bookings: [], maintenanceDay: 3, slotDurationMinutes: 60 };
        expect(getMachineOperatingState({ ...input, now: new Date('2026-05-06T16:59:00Z') })).toBe('maintenance');
        expect(getMachineOperatingState({ ...input, now: new Date('2026-05-06T17:00:00Z') })).toBe('available');
        expect(getMachineOperatingState({ ...input, now: new Date('2026-05-06T19:59:00Z') })).toBe('available');
        expect(getMachineOperatingState({ ...input, now: new Date('2026-05-06T20:59:00Z') })).toBe('available');
        expect(getMachineOperatingState({ ...input, now: new Date('2026-05-06T21:00:00Z') })).toBe('closed');
    });

    it('keeps a 21:00 booking occupied until the wash finishes', () => {
        expect(getMachineOperatingState({
            machine,
            bookings: [createBooking({})],
            maintenanceDay: 3,
            now: new Date('2026-05-05T18:30:00.000Z'), // 21:30 Belarus time
        })).toBe('occupied');
    });

    it('uses the configured duration when a booking has no stored end time', () => {
        expect(getMachineOperatingState({
            machine,
            bookings: [createBooking({ startTime: '18:00', endTime: '' })],
            maintenanceDay: 3,
            slotDurationMinutes: 60,
            now: new Date('2026-05-05T15:45:00.000Z'), // 18:45 Belarus time
        })).toBe('occupied');
    });

    it('marks a machine available during bookable hours when it has no active booking', () => {
        expect(getMachineOperatingState({
            machine,
            bookings: [],
            maintenanceDay: 3,
            now: new Date('2026-05-05T12:00:00.000Z'), // 15:00 Belarus time
        })).toBe('available');
    });
});
