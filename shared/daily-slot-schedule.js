export const SLOT_DAY_START_TIME = '09:00'
export const SLOT_MAINTENANCE_START_TIME = '20:00'
// Store midnight as the end of the booking's own day.
export const SLOT_DAY_END_TIME = '24:00'
export const SLOT_DAY_END_LABEL = '00:00'
export const DEFAULT_SLOT_DURATION_MINUTES = 90
export const MIN_SLOT_DURATION_MINUTES = 30
export const MAX_SLOT_DURATION_MINUTES = 240

export const normalizeSlotDurationMinutes = (value, fallback = DEFAULT_SLOT_DURATION_MINUTES) => {
  const parsed = Number(value)
  const parsedFallback = Number(fallback)
  const source = Number.isFinite(parsed) ? parsed
    : Number.isFinite(parsedFallback) ? parsedFallback : DEFAULT_SLOT_DURATION_MINUTES
  return Math.min(MAX_SLOT_DURATION_MINUTES, Math.max(MIN_SLOT_DURATION_MINUTES, Math.round(source / 5) * 5))
}

const toMinutes = (time) => {
  const [hour, minute] = time.split(':').map(Number)
  return hour * 60 + minute
}

const formatTime = (minutes) => (
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
)

export const getSlotDayStartTime = (weekday, maintenanceDay = 3) => (
  weekday === maintenanceDay ? SLOT_MAINTENANCE_START_TIME : SLOT_DAY_START_TIME
)

export const buildTimeSlots = (
  durationMinutes = DEFAULT_SLOT_DURATION_MINUTES,
  startTime = SLOT_DAY_START_TIME,
  endTime = SLOT_DAY_END_TIME,
) => {
  const duration = normalizeSlotDurationMinutes(durationMinutes)
  const end = toMinutes(endTime)
  const slots = []
  for (let start = toMinutes(startTime); start + duration <= end; start += duration) {
    slots.push(formatTime(start))
  }
  return slots
}

export const getDailyTimeSlots = (weekday, { maintenanceDay = 3, slotDurationMinutes } = {}) => (
  buildTimeSlots(slotDurationMinutes, getSlotDayStartTime(weekday, maintenanceDay))
)

export const getDailySlotEndTime = (weekday, startTime, settings) => {
  if (!getDailyTimeSlots(weekday, settings).includes(startTime)) return null
  return formatTime(toMinutes(startTime) + normalizeSlotDurationMinutes(settings?.slotDurationMinutes))
}
