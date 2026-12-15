import { createHash } from 'node:crypto'
import { getStore } from '@netlify/blobs'
import { decodeFirestoreDocument, getFirestoreDocument, runFirestoreQueryDocuments } from './_resident-firestore.js'
import { getReminderPreference } from './_reminder-preferences.js'
import { buildReminderEmail, sendBrevoEmail } from './_reminder-email.js'
import {
  getStudentPushRecord,
  isPushConfigured,
  listAllPushSubscriptions,
  pruneExpiredPushEndpoints,
} from './_push-subscriptions.js'
import {
  buildBookingPushPayload,
  buildWeeklyReleasePushPayload,
  sendWebPushToSubscriptions,
} from './_push-notifications.js'
import { SLOT_DAY_END_LABEL, SLOT_DAY_END_TIME } from '../../shared/daily-slot-schedule.js'
import { getVipWeeks } from '../../shared/vip-recurring.js'
import { getStudentBookingReleaseTime } from '../../shared/student-booking-schedule.js'

const BOOKINGS_COL = 'bookings'
const DELIVERIES_STORE = 'booking-reminder-deliveries'
const REMINDER_ADVANCE_MS = 15 * 60 * 1000
const EARLY_TOLERANCE_MS = 60 * 1000
const LATE_TOLERANCE_MS = 90 * 1000
const BOOKING_FIELDS = ['id', 'studentId', 'studentName', 'roomNumber', 'machineId', 'date', 'startTime', 'endTime', 'createdAt']
const MINUTE_MS = 60 * 1000
const WEEKLY_RELEASE_BATCH_SIZE = 20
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

const isClosedOvernightMinute = (time) => time > '00:01' && time < '08:59'

const getReminderBookingDocuments = async (nowMs) => {
  // Group due minutes by local date so each event kind needs one query per day touched.
  const firstEventMinute = Math.ceil((nowMs + REMINDER_ADVANCE_MS - LATE_TOLERANCE_MS) / MINUTE_MS) * MINUTE_MS
  const lastEventTime = nowMs + REMINDER_ADVANCE_MS + EARLY_TOLERANCE_MS
  const timesByField = { startTime: new Map(), endTime: new Map() }
  for (let timestamp = firstEventMinute; timestamp <= lastEventTime; timestamp += MINUTE_MS) {
    const date = belarusDate(timestamp)
    const time = reminderTimeFormatter.format(timestamp)
    if (isClosedOvernightMinute(time)) continue
    addReminderTime(timesByField.startTime, date, time)
    addReminderTime(timesByField.endTime, date, time)
    if (time === SLOT_DAY_END_LABEL) {
      addReminderTime(timesByField.endTime, belarusDate(timestamp - MINUTE_MS), SLOT_DAY_END_TIME)
    }
  }

  if (timesByField.startTime.size === 0 && timesByField.endTime.size === 0) {
    return []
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

export const getDueWeeklyReleaseReminder = (nowMs) => {
  const [currentWeek, nextWeek] = getVipWeeks(new Date(nowMs))
  const releaseTime = getStudentBookingReleaseTime(currentWeek)
  const lead = releaseTime - nowMs
  if (
    !Number.isFinite(lead)
    || lead < REMINDER_ADVANCE_MS - LATE_TOLERANCE_MS
    || lead > REMINDER_ADVANCE_MS
  ) {
    return null
  }
  return { weekId: nextWeek.weekId, releaseTime }
}

const deliveryStore = () => getStore({ name: DELIVERIES_STORE, consistency: 'strong' })

const claimDeliveryKey = async (keyParts, metadata) => {
  const deliveryId = createHash('sha256')
    .update(JSON.stringify(keyParts))
    .digest('hex')
  const result = await deliveryStore().setJSON(deliveryId, metadata, { onlyIfNew: true })
  return result.modified ? deliveryId : null
}

const claimDelivery = async (booking, kind, nowMs) => (
  // A slot ID can be reused after a cancellation. A new booking needs its own reminder.
  claimDeliveryKey([booking.id, booking.studentId, booking.createdAt ?? null, kind], {
    bookingId: booking.id, kind, claimedAt: nowMs,
  })
)

const releaseDelivery = async (deliveryId) => {
  await deliveryStore().delete(deliveryId)
}

const isCurrentBookingMatch = (current, booking) => Boolean(
  current
  && current.studentId === booking.studentId
  && current.date === booking.date
  && current.startTime === booking.startTime
  && current.endTime === booking.endTime
  && current.createdAt === booking.createdAt
)

const dispatchPushToDevice = async ({ studentId, subscription, payload, key, metadata }) => {
  const deliveryId = await claimDeliveryKey([...key, subscription.endpoint], metadata)
  if (!deliveryId) return 'skipped'

  let result
  try {
    result = await sendWebPushToSubscriptions([subscription], payload)
  } catch (error) {
    await releaseDelivery(deliveryId)
    throw error
  }

  if (result.sent > 0) return 'sent'
  if (result.expiredEndpoints.length > 0) {
    await pruneExpiredPushEndpoints(studentId, result.expiredEndpoints)
    return 'skipped'
  }
  await releaseDelivery(deliveryId)
  return 'failed'
}

export const dispatchBookingReminders = async ({ now = new Date() } = {}) => {
  const nowMs = now.getTime()
  const bookingDocs = await getReminderBookingDocuments(nowMs)
  const pushEnabled = isPushConfigured()
  const summary = {
    examined: bookingDocs.length,
    sent: 0,
    skipped: 0,
    failed: 0,
    pushSent: 0,
    pushSkipped: 0,
    pushFailed: 0,
  }

  for (const document of bookingDocs) {
    const booking = decodeFirestoreDocument(document)
    if (!booking.id || !booking.studentId) continue
    for (const kind of getDueReminderKinds(booking, nowMs)) {
      let verifiedCurrent
      const resolveVerifiedCurrent = async () => {
        if (verifiedCurrent !== undefined) return verifiedCurrent
        const currentDoc = await getFirestoreDocument(BOOKINGS_COL, booking.id, BOOKING_FIELDS)
        const current = currentDoc ? decodeFirestoreDocument(currentDoc) : null
        verifiedCurrent = isCurrentBookingMatch(current, booking) ? current : null
        return verifiedCurrent
      }

      let deliveryId = null
      try {
        const preference = await getReminderPreference(booking.studentId)
        if (!preference?.enabled || !preference.email) {
          summary.skipped += 1
        } else {
          deliveryId = await claimDelivery(booking, kind, nowMs)
          if (!deliveryId) {
            summary.skipped += 1
          } else {
            const current = await resolveVerifiedCurrent()
            if (!current) {
              await releaseDelivery(deliveryId)
              deliveryId = null
              summary.skipped += 1
            } else {
              const email = buildReminderEmail(kind, current)
              await sendBrevoEmail({ to: preference.email, ...email, tags: [`booking-${kind}-reminder`] })
              summary.sent += 1
            }
          }
        }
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

      if (!pushEnabled) continue

      try {
        const pushRecord = await getStudentPushRecord(booking.studentId)
        const subscriptions = Array.isArray(pushRecord?.subscriptions) ? pushRecord.subscriptions : []
        if (subscriptions.length === 0) {
          summary.pushSkipped += 1
          continue
        }

        const current = await resolveVerifiedCurrent()
        if (!current) {
          summary.pushSkipped += 1
          continue
        }

        const results = await Promise.allSettled(subscriptions.map((subscription) => {
          const lang = (subscription.language ?? pushRecord.language) === 'ru' ? 'ru' : 'en'
          return dispatchPushToDevice({
            studentId: booking.studentId,
            subscription,
            payload: buildBookingPushPayload(kind, current, lang),
            key: ['push', booking.id, booking.studentId, booking.createdAt ?? null, kind],
            metadata: { bookingId: booking.id, kind, channel: 'push', claimedAt: nowMs },
          })
        }))
        if (results.some((result) => result.status === 'fulfilled' && result.value === 'sent')) {
          summary.pushSent += 1
        } else if (results.every((result) => result.status === 'fulfilled' && result.value === 'skipped')) {
          summary.pushSkipped += 1
        }
        if (results.some((result) => result.status === 'rejected' || result.value === 'failed')) {
          summary.pushFailed += 1
        }
      } catch (error) {
        summary.pushFailed += 1
        console.error('Booking push reminder delivery failed', { bookingId: booking.id, kind, error })
      }
    }
  }
  return summary
}

export const dispatchWeeklyReleasePushReminders = async ({ now = new Date() } = {}) => {
  const nowMs = now.getTime()
  if (!isPushConfigured()) {
    return { due: false, sent: 0, skipped: 0, failed: 0 }
  }

  const due = getDueWeeklyReleaseReminder(nowMs)
  if (!due) {
    return { due: false, sent: 0, skipped: 0, failed: 0 }
  }

  const subscriptions = await listAllPushSubscriptions()
  const summary = { due: true, weekId: due.weekId, sent: 0, skipped: 0, failed: 0 }

  for (let index = 0; index < subscriptions.length; index += WEEKLY_RELEASE_BATCH_SIZE) {
    const batch = subscriptions.slice(index, index + WEEKLY_RELEASE_BATCH_SIZE)
    await Promise.all(batch.map(async (item) => {
      try {
        const outcome = await dispatchPushToDevice({
          studentId: item.studentId,
          subscription: item.subscription,
          payload: buildWeeklyReleasePushPayload(due.weekId, item.language),
          key: ['weekly-release-push', due.weekId],
          metadata: { weekId: due.weekId, studentId: item.studentId, channel: 'weekly-release-push', claimedAt: nowMs },
        })
        summary[outcome] += 1
      } catch (error) {
        summary.failed += 1
        console.error('Weekly release push reminder failed', { weekId: due.weekId, studentId: item.studentId, error })
      }
    }))
  }

  return summary
}
