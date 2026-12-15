import { dispatchBookingReminders, dispatchWeeklyReleasePushReminders } from './_booking-reminders.js'

const handler = async () => {
  const [bookingSummary, weeklyReleaseSummary] = await Promise.all([
    dispatchBookingReminders(),
    dispatchWeeklyReleasePushReminders(),
  ])
  console.log('Booking reminders summary', { bookingSummary, weeklyReleaseSummary })
  return new Response(null, { status: 204 })
}

export default handler

export const config = { schedule: '*/5 * * * *' }
