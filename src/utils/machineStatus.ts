import type { Booking, Machine } from '../types';
import { getBookingEndTime, getSlotDayStartTime, normalizeSlotDurationMinutes, SLOT_DAY_END_TIME } from './slotSchedule';
import { formatBelarusDate, getBelarusDate, getBelarusNow, getBelarusWeekday, getTimeStringMinutes } from './time';

export type MachineOperatingState = 'available' | 'occupied' | 'maintenance' | 'closed';

interface MachineOperatingStatusInput {
    machine: Machine;
    bookings: Booking[];
    maintenanceDay: number;
    slotDurationMinutes?: number;
    now?: Date;
}

export const getMachineOperatingState = ({
    machine,
    bookings,
    maintenanceDay,
    slotDurationMinutes,
    now = new Date(),
}: MachineOperatingStatusInput): MachineOperatingState => {
    const durationMinutes = normalizeSlotDurationMinutes(slotDurationMinutes);
    const belarusDate = getBelarusDate(now);
    const currentBWeekday = getBelarusWeekday(belarusDate);

    if (machine.status === 'maintenance') {
        return 'maintenance';
    }

    const belarusNow = getBelarusNow(now);
    const today = formatBelarusDate(belarusDate);
    const nowMinutes = belarusNow.getUTCHours() * 60 + belarusNow.getUTCMinutes();

    const currentBooking = bookings.find((booking) => {
        if (booking.date !== today || booking.machineId !== machine.id) return false;
        const startMinutes = getTimeStringMinutes(booking.startTime);
        const endMinutes = getTimeStringMinutes(getBookingEndTime(booking, durationMinutes));
        return nowMinutes >= startMinutes && nowMinutes < endMinutes;
    });

    if (currentBooking) {
        return 'occupied';
    }

    const opensAt = getTimeStringMinutes(getSlotDayStartTime(currentBWeekday, maintenanceDay));
    const closesAt = getTimeStringMinutes(SLOT_DAY_END_TIME);

    if (nowMinutes < opensAt) {
        return currentBWeekday === maintenanceDay ? 'maintenance' : 'closed';
    }

    return nowMinutes >= closesAt ? 'closed' : 'available';
};
