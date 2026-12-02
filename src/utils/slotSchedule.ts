import type { AppSettings, Booking } from '../types';
import { DEFAULT_SLOT_DURATION_MINUTES, normalizeSlotDurationMinutes } from '../../shared/daily-slot-schedule.js';
import { addMinutesToTimeString, getTimeStringMinutes } from './time';

export {
    buildTimeSlots,
    getDailyTimeSlots,
    getSlotDayStartTime,
    MAX_SLOT_DURATION_MINUTES,
    MIN_SLOT_DURATION_MINUTES,
    normalizeSlotDurationMinutes,
    SLOT_DAY_END_LABEL,
    SLOT_DAY_END_TIME,
    SLOT_MAINTENANCE_START_TIME,
} from '../../shared/daily-slot-schedule.js';
export const SLOT_DURATION_PRESETS = [45, 60, 75, 90, 120] as const;

export const getSlotDurationMinutes = (settings?: Partial<AppSettings> | null) => (
    normalizeSlotDurationMinutes(settings?.slotDurationMinutes)
);

export const formatSlotDurationLabel = (durationMinutes: number) => {
    const duration = normalizeSlotDurationMinutes(durationMinutes);
    const hours = Math.floor(duration / 60);
    const minutes = duration % 60;

    if (hours > 0 && minutes > 0) return `${hours}h ${minutes}m`;
    if (hours > 0) return `${hours}h`;
    return `${minutes}m`;
};

export const getBookingEndTime = (
    booking: Pick<Booking, 'startTime' | 'endTime'>,
    fallbackDurationMinutes: number = DEFAULT_SLOT_DURATION_MINUTES
) => {
    const startMinutes = getTimeStringMinutes(booking.startTime);
    const endMinutes = booking.endTime ? getTimeStringMinutes(booking.endTime) : NaN;

    if (Number.isFinite(startMinutes) && Number.isFinite(endMinutes) && endMinutes > startMinutes) {
        return booking.endTime;
    }

    return addMinutesToTimeString(booking.startTime, normalizeSlotDurationMinutes(fallbackDurationMinutes));
};

export const getBookingDurationMinutes = (
    booking: Pick<Booking, 'startTime' | 'endTime'>,
    fallbackDurationMinutes: number = DEFAULT_SLOT_DURATION_MINUTES
) => {
    const startMinutes = getTimeStringMinutes(booking.startTime);
    const endMinutes = getTimeStringMinutes(getBookingEndTime(booking, fallbackDurationMinutes));

    if (Number.isFinite(startMinutes) && Number.isFinite(endMinutes) && endMinutes > startMinutes) {
        return endMinutes - startMinutes;
    }

    return normalizeSlotDurationMinutes(fallbackDurationMinutes);
};
