import { createHash } from 'node:crypto'
import { getStore } from '@netlify/blobs'
import { decodeFirestoreDocument, getFirestoreDocument, runFirestoreQueryDocuments } from './_resident-firestore.js'
import { getReminderPreference } from './_reminder-preferences.js'
import { buildReminderEmail, sendBrevoEmail } from './_reminder-email.js'
import { SLOT_DAY_END_LABEL, SLOT_DAY_END_TIME } from '../../shared/daily-slot-schedule.js'

const BOOKINGS_COL = 'bookings'
const DELIVERIES_STORE = 'booking-reminder-deliveries'
const REMINDER_ADVANCE_MS = 15 * 60 * 1000
const EARLY_TOLERANCE_MS = 60 * 1000
const LATE_TOLERANCE_MS = 90 * 1000
const BOOKING_FIELDS = ['id', 'studentId', 'studentName', 'roomNumber', 'machineId', 'date', 'startTime', 'endTime', 'createdAt']
const MINUTE_MS = 60 * 1000
const reminderTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Minsk', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export const parseBookingTime = (date, time) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || !/^\d{2}:\d{2}$/.test(time ?? '')) return NaN
  const timestamp = Date.parse(`${date}T${time}:00+03:00`)
  return Number.isFinite(timestamp) ? timestamp : NaN
}

const belarusDate = (timestamp) => new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Minsk', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(timestamp)

const addReminderTime = (timesByDate, date, time) => {
  if (!timesByDate.has(date)) timesByDate.set(date, [])
  timesByDate.get(date).push({ stringValue: time })
}

const getReminderBookingDocuments = async (nowMs) => {
  // Group due minutes by local date so each event kind needs one query per day touched.
  const firstEventMinute = Math.ceil((nowMs + REMINDER_ADVANCE_MS - LATE_TOLERANCE_MS) / MINUTE_MS) * MINUTE_MS
  const lastEventTime = nowMs + REMINDER_ADVANCE_MS + EARLY_TOLERANCE_MS
  const timesByField = { startTime: new Map(), endTime: new Map() }
  for (let timestamp = firstEventMinute; timestamp <= lastEventTime; timestamp += MINUTE_MS) {
    const date = belarusDate(timestamp)
    const time = reminderTimeFormatter.format(timestamp)
    addReminderTime(timesByField.startTime, date, time)
    addReminderTime(timesByField.endTime, date, time)
    if (time === SLOT_DAY_END_LABEL) {
      addReminderTime(timesByField.endTime, belarusDate(timestamp - MINUTE_MS), SLOT_DAY_END_TIME)
    }
  }

  const queries = []
  for (const [fieldPath, timesByDate] of Object.entries(timesByField)) {
    for (const [date, times] of timesByDate) {
      queries.push(runFirestoreQueryDocuments({
        collectionId: BOOKINGS_COL,
        filters: [
          { fieldPath: 'date', op: 'EQUAL', value: { stringValue: date } },
          { fieldPath, op: 'IN', value: { arrayValue: { values: times } } },
        ],
        fieldPaths: BOOKING_FIELDS,
        limit: 400 * times.length,
      }))
    }
  }
  const results = await Promise.all(queries)
  // A booking can match both queries. Keep one candidate so retries and delivery
  // claims retain their existing behavior.
  return [...new Map(results.flat().map((document) => [
    document.name ?? decodeFirestoreDocument(document).id, document,
  ])).values()]
}

export const getDueReminderKinds = (booking, nowMs) => {
  return /** @type {Array<'start' | 'collect'>} */ (['start', 'collect']).filter((kind) => {
    const eventTime = parseBookingTime(booking.date, kind === 'start' ? booking.startTime : booking.endTime)
    const lead = eventTime - nowMs
    return Number.isFinite(lead)
      && lead >= REMINDER_ADVANCE_MS - LATE_TOLERANCE_MS
      && lead <= REMINDER_ADVANCE_MS + EARLY_TOLERANCE_MS
  })
}

const deliveryStore = () => getStore({ name: DELIVERIES_STORE, consistency: 'strong' })

const claimDelivery = async (booking, kind, nowMs) => {
  // A slot ID can be reused after a cancellation. A new booking needs its own reminder.
  const deliveryId = createHash('sha256')
    .update(JSON.stringify([booking.id, booking.studentId, booking.createdAt ?? null, kind]))
    .digest('hex')
  const result = await deliveryStore().setJSON(deliveryId, {
    bookingId: booking.id, kind, claimedAt: nowMs,
  }, { onlyIfNew: true })
  return result.modified ? deliveryId : null
}

const releaseDelivery = async (deliveryId) => {
  await deliveryStore().delete(deliveryId)
}

export const dispatchBookingReminders = async ({ now = new Date() } = {}) => {
  const nowMs = now.getTime()
  const bookingDocs = await getReminderBookingDocuments(nowMs)
  const summary = { examined: bookingDocs.length, sent: 0, skipped: 0, failed: 0 }

  for (const document of bookingDocs) {
    const booking = decodeFirestoreDocument(document)
    if (!booking.id || !booking.studentId) continue
    for (const kind of getDueReminderKinds(booking, nowMs)) {
      let deliveryId = null
      try {
        const preference = await getReminderPreference(booking.studentId)
        if (!preference?.enabled || !preference.email) {
          summary.skipped += 1
          continue
        }
        deliveryId = await claimDelivery(booking, kind, nowMs)
        if (!deliveryId) {
          summary.skipped += 1
          continue
        }
        const currentDoc = await getFirestoreDocument(BOOKINGS_COL, booking.id, BOOKING_FIELDS)
        const current = currentDoc ? decodeFirestoreDocument(currentDoc) : null
        if (!current || current.studentId !== booking.studentId
          || current.date !== booking.date || current.startTime !== booking.startTime
          || current.endTime !== booking.endTime || current.createdAt !== booking.createdAt) {
          await releaseDelivery(deliveryId)
          deliveryId = null
          summary.skipped += 1
          continue
        }
        const email = buildReminderEmail(kind, current)
        await sendBrevoEmail({ to: preference.email, ...email, tags: [`booking-${kind}-reminder`] })
        summary.sent += 1
      } catch (error) {
        summary.failed += 1
        console.error('Booking reminder delivery failed', { bookingId: booking.id, kind, error })
        if (deliveryId) {
          try {
            await releaseDelivery(deliveryId)
          } catch (releaseError) {
            console.error('Booking reminder claim release failed', { bookingId: booking.id, kind, releaseError })
          }
        }
      }
    }
  }
  return summary
}
