type SlotSettings = { maintenanceDay?: number; slotDurationMinutes?: number };

export const SLOT_DAY_START_TIME: '09:00';
export const SLOT_MAINTENANCE_START_TIME: '20:00';
export const SLOT_DAY_END_TIME: '24:00';
export const SLOT_DAY_END_LABEL: '00:00';
export const DEFAULT_SLOT_DURATION_MINUTES: 90;
export const MIN_SLOT_DURATION_MINUTES: 30;
export const MAX_SLOT_DURATION_MINUTES: 240;
export function normalizeSlotDurationMinutes(value: unknown, fallback?: number): number;
export function getSlotDayStartTime(weekday: number, maintenanceDay?: number): string;
export function buildTimeSlots(durationMinutes?: number, startTime?: string, endTime?: string): string[];
export function getDailyTimeSlots(weekday: number, settings?: SlotSettings): string[];
export function getDailySlotEndTime(weekday: number, startTime: string, settings?: SlotSettings): string | null;
