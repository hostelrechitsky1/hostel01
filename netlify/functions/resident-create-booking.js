import {
  commitFirestoreWrites,
  decodeFirestoreDocument,
  encodeFirestoreDocument,
  getFirestoreDocument,
  jsonResponse,
} from './_resident-firestore.js'
import { getReleasedStudentBookingWeek } from '../../shared/student-booking-schedule.js'
import { getDailySlotEndTime } from '../../shared/daily-slot-schedule.js'

const BOOKINGS_COL = 'bookings'
const BOOKING_LIMITS_COL = 'bookingLimits'
const NO_CACHE = { 'Cache-Control': 'no-store' }
const validId = (value) => typeof value === 'string' && value.length > 0 && !value.includes('/')

const getBookingConflictDetails = async (slotId, limitId) => {
  try {
    const [slotDoc, limitDoc] = await Promise.all([
      getFirestoreDocument(BOOKINGS_COL, slotId),
      getFirestoreDocument(BOOKING_LIMITS_COL, limitId),
    ])

    if (slotDoc) {
      return {
        error: 'Slot already booked by another student. Please try a different time.',
        errorCode: 'slot_conflict',
      }
    }

    if (limitDoc) {
      return {
        error: 'You have already booked a slot for this week.',
        errorCode: 'weekly_limit',
      }
    }
  } catch (error) {
    console.error('Failed to inspect booking conflict details', error)
  }

  return {
    error: 'This slot is no longer available right now. Please refresh and try another slot.',
    errorCode: 'unknown_conflict',
  }
}

export const handler = async (event) => {
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, { success: false, error: 'Method not allowed' })
  }

  const receivedAt = new Date()
  let booking
  try {
    booking = JSON.parse(event.body ?? '{}')
  } catch {
    return jsonResponse(400, { success: false, error: 'Invalid booking request' }, NO_CACHE)
  }
  if (!validId(booking?.studentId) || !validId(booking?.machineId)
    || typeof booking?.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(booking.date)
    || typeof booking?.startTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(booking.startTime)) {
    return jsonResponse(400, { success: false, error: 'Invalid booking fields' }, NO_CACHE)
  }

  const releasedWeek = getReleasedStudentBookingWeek(receivedAt)
  if (booking.date < releasedWeek.start || booking.date > releasedWeek.end || booking.weekId !== releasedWeek.weekId) {
    return jsonResponse(403, {
      success: false,
      error: 'You can only book slots in the currently released week. Next week opens Saturday at 16:00 Minsk time.',
      errorCode: 'week_not_open',
    }, NO_CACHE)
  }

  const slotStart = new Date(`${booking.date}T${booking.startTime}:00+03:00`)
  const localSlotDate = new Date(slotStart.getTime() + 3 * 60 * 60 * 1000)
  if (!Number.isFinite(slotStart.getTime()) || localSlotDate.toISOString().slice(0, 10) !== booking.date) {
    return jsonResponse(400, { success: false, error: 'Invalid booking date' }, NO_CACHE)
  }
  if (slotStart <= receivedAt) {
    return jsonResponse(409, { success: false, error: 'This slot has already started.' }, NO_CACHE)
  }

  let endTime
  try {
    const config = await getFirestoreDocument('settings', 'config', ['forceCloseBookings', 'maintenanceDay', 'slotDurationMinutes'])
    const settings = config ? decodeFirestoreDocument(config, false) : {}
    if (settings.forceCloseBookings === true) {
      return jsonResponse(403, { success: false, error: 'Bookings are currently closed.' }, NO_CACHE)
    }
    endTime = getDailySlotEndTime(localSlotDate.getUTCDay(), booking.startTime, settings)
  } catch (error) {
    console.error('Unable to check the booking schedule', error)
    return jsonResponse(503, { success: false, error: 'Unable to confirm the booking right now. Please try again.' }, NO_CACHE)
  }
  if (!endTime) {
    return jsonResponse(409, { success: false, error: 'This time is outside the booking schedule. Refresh to see available slots.' }, NO_CACHE)
  }

  const slotId = `${booking.date}_${booking.machineId}_${booking.startTime.replace(':', '-')}`
  const limitId = `${booking.studentId}_${releasedWeek.weekId}`
  const bookingRecord = {
    id: slotId,
    studentId: booking.studentId,
    machineId: booking.machineId,
    studentName: booking.studentName,
    roomNumber: booking.roomNumber,
    date: booking.date,
    startTime: booking.startTime,
    endTime,
    weekId: releasedWeek.weekId,
    createdAt: receivedAt.getTime(),
  }

  try {
    await commitFirestoreWrites([
      {
        update: encodeFirestoreDocument(BOOKINGS_COL, slotId, bookingRecord),
        currentDocument: { exists: false },
      },
      {
        update: encodeFirestoreDocument(BOOKING_LIMITS_COL, limitId, {
          studentId: booking.studentId,
          weekId: releasedWeek.weekId,
          bookingId: slotId,
        }),
        currentDocument: { exists: false },
      },
    ])

    return jsonResponse(200, {
      success: true,
      booking: bookingRecord,
    }, NO_CACHE)
  } catch (error) {
    console.error('resident-create-booking failed', error)

    return jsonResponse(409, {
      success: false,
      ...await getBookingConflictDetails(slotId, limitId),
    }, NO_CACHE)
  }
}
