import { getVipWeeks } from './vip-recurring.js'

export const getReleasedStudentBookingWeek = (now = new Date()) => {
  const [currentWeek, nextWeek] = getVipWeeks(now)
  // The last day of the current week is Sunday. Release next week on
  // Saturday at 16:00 Minsk time (13:00 UTC).
  const releaseTime = Date.parse(`${currentWeek.end}T13:00:00Z`) - 86_400_000
  return now.getTime() < releaseTime ? currentWeek : nextWeek
}
