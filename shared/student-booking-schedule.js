import { getVipWeeks } from './vip-recurring.js'

// The week ends on Sunday; Saturday 16:00 Minsk is Saturday 13:00 UTC.
export const getStudentBookingReleaseTime = (week) => Date.parse(`${week.end}T13:00:00Z`) - 86_400_000

export const getReleasedStudentBookingWeek = (now = new Date()) => {
  const [currentWeek, nextWeek] = getVipWeeks(now)
  return now.getTime() < getStudentBookingReleaseTime(currentWeek) ? currentWeek : nextWeek
}
