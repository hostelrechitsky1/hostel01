import {
  dispatchBookingReminders,
  dispatchLowSlotPushReminders,
  dispatchWeeklyReleasePushReminders,
} from './_booking-reminders.js'

const handler = async () => {
  const [bookingSummary, weeklyReleaseSummary, lowSlotsSummary] = await Promise.all([
    dispatchBookingReminders(),
    dispatchWeeklyReleasePushReminders(),
    dispatchLowSlotPushReminders(),
  ])
  console.log('Booking reminders summary', { bookingSummary, weeklyReleaseSummary, lowSlotsSummary })
  return new Response(null, { status: 204 })
}

export default handler

export const config = { schedule: '*/5 * * * *' }
