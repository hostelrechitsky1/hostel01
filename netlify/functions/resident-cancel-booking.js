import {
  commitFirestoreWrites,
  decodeFirestoreDocument,
  getFirestoreDocument,
  getFirestoreDocumentName,
  jsonResponse,
} from './_resident-firestore.js'
import { verifyResidentIdentity } from './_reminder-preferences.js'

const BELARUS_UTC_OFFSET_HOURS = 3
const BOOKINGS_COL = 'bookings'
const BOOKING_LIMITS_COL = 'bookingLimits'
const NO_CACHE = { 'Cache-Control': 'no-store' }
const bookingChanged = () => jsonResponse(409, {
  success: false,
  error: 'This booking has changed. Refresh before cancelling.',
  errorCode: 'booking_changed',
}, NO_CACHE)

const parseBelarusDateTimeToUtcMs = (dateString, timeString) => {
  const [year, month, day] = dateString.split('-').map(Number)
  const [hours, minutes] = timeString.split(':').map(Number)

  return Date.UTC(
    year,
    Math.max((month || 1) - 1, 0),
    day || 1,
    (hours || 0) - BELARUS_UTC_OFFSET_HOURS,
    minutes || 0,
    0,
    0
  )
}

export const handler = async (event) => {
  try {
    if (event.httpMethod !== 'POST') {
      return jsonResponse(405, { success: false, error: 'Method not allowed' })
    }

    const payload = JSON.parse(event.body ?? '{}')
    const bookingId = typeof payload?.bookingId === 'string' ? payload.bookingId.trim() : ''
    const studentId = typeof payload?.studentId === 'string' ? payload.studentId.trim() : ''

    if (!/^[^\u0000-\u001f/]{1,200}$/u.test(bookingId) || !studentId || !Number.isSafeInteger(payload?.createdAt)) {
      return jsonResponse(400, {
        success: false,
        error: 'Refresh the page and select the booking again before cancelling.',
        errorCode: 'system_error',
      }, NO_CACHE)
    }

    const student = await verifyResidentIdentity({ studentId, roomNumber: payload.roomNumber, pin: payload.pin })
    if (!student?.pin || student.id !== studentId) {
      return jsonResponse(403, {
        success: false,
        error: 'Your room PIN could not be verified. Sign in again or ask the hostel manager for help.',
        errorCode: 'identity_not_verified',
      }, NO_CACHE)
    }

    const bookingDoc = await getFirestoreDocument(BOOKINGS_COL, bookingId)
    if (!bookingDoc) {
      return jsonResponse(404, {
        success: false,
        error: 'This booking was already removed.',
        errorCode: 'not_found',
      }, {
        'Cache-Control': 'no-store',
      })
    }

    const booking = decodeFirestoreDocument(bookingDoc)
    if (booking.studentId !== studentId) {
      return jsonResponse(403, {
        success: false,
        error: 'You can only cancel your own booking.',
        errorCode: 'not_allowed',
      }, {
        'Cache-Control': 'no-store',
      })
    }

    if (booking.createdAt !== payload.createdAt) return bookingChanged()

    const bookingStartAtMs = parseBelarusDateTimeToUtcMs(booking.date, booking.startTime)
    if (bookingStartAtMs <= Date.now()) {
      return jsonResponse(409, {
        success: false,
        error: 'This booking has already started and can no longer be cancelled.',
        errorCode: 'already_started',
      }, {
        'Cache-Control': 'no-store',
      })
    }

    const limitId = `${booking.studentId}_${booking.weekId}`
    const limitDoc = await getFirestoreDocument(BOOKING_LIMITS_COL, limitId)
    const writes = [{
      delete: getFirestoreDocumentName(BOOKINGS_COL, bookingId),
      currentDocument: { updateTime: bookingDoc.updateTime },
    }]
    if (limitDoc && decodeFirestoreDocument(limitDoc).bookingId === bookingId) {
      writes.push({
        delete: getFirestoreDocumentName(BOOKING_LIMITS_COL, limitId),
        currentDocument: { updateTime: limitDoc.updateTime },
      })
    }
    try {
      await commitFirestoreWrites(writes)
    } catch (error) {
      const latestBooking = await getFirestoreDocument(BOOKINGS_COL, bookingId)
      if (latestBooking?.updateTime !== bookingDoc.updateTime) return bookingChanged()
      throw error
    }

    return jsonResponse(200, {
      success: true,
      bookingId,
    }, {
      'Cache-Control': 'no-store',
    })
  } catch (error) {
    console.error('resident-cancel-booking failed', error)
    return jsonResponse(500, {
      success: false,
      error: 'Unable to cancel the booking right now. Please try again.',
      errorCode: 'system_error',
    }, {
      'Cache-Control': 'no-store',
    })
  }
}
