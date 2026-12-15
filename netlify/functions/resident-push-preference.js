import { verifyResidentIdentity } from './_reminder-preferences.js'
import {
  getStudentPushRecord,
  getStudentPushStatus,
  isPushConfigured,
  normalizePushEndpoint,
  pruneExpiredPushEndpoints,
  removeStudentPushSubscription,
  upsertStudentPushSubscription,
  validatePushSubscription,
} from './_push-subscriptions.js'
import { buildTestPushPayload, sendWebPushToSubscriptions } from './_push-notifications.js'

const reply = (status, body) => Response.json(body, {
  status,
  headers: { 'Cache-Control': 'no-store' },
})

export default async (request) => {
  if (request.method !== 'POST') return reply(405, { error: 'Method not allowed' })

  let payload
  try { payload = await request.json() }
  catch { return reply(400, { error: 'Invalid request body.' }) }
  if (!payload || typeof payload !== 'object') return reply(400, { error: 'Invalid request body.' })

  try {
    const student = await verifyResidentIdentity(payload)
    if (!student) return reply(403, { error: 'Please sign in again to manage push alerts.' })

    if (payload.action === 'status') {
      return reply(200, await getStudentPushStatus(student.id, payload.endpoint))
    }

    if (payload.action === 'unsubscribe') {
      const endpoint = normalizePushEndpoint(payload.endpoint)
      if (!endpoint) return reply(400, { error: 'A push subscription for this device is required.' })
      await removeStudentPushSubscription(student.id, endpoint)
      return reply(200, await getStudentPushStatus(student.id, endpoint))
    }

    if (payload.action === 'subscribe') {
      if (!isPushConfigured()) {
        return reply(503, { error: 'Push notifications are not configured yet.' })
      }
      const validated = validatePushSubscription(payload.subscription)
      if (!validated) {
        return reply(400, { error: 'Invalid push subscription.' })
      }
      await upsertStudentPushSubscription(student.id, validated, payload.language)
      return reply(200, await getStudentPushStatus(student.id, validated.endpoint))
    }

    if (payload.action === 'test') {
      if (!isPushConfigured()) {
        return reply(503, { error: 'Push notifications are not configured yet.' })
      }
      const record = await getStudentPushRecord(student.id)
      const subscriptions = Array.isArray(record?.subscriptions) ? record.subscriptions : []
      const requestedEndpoint = normalizePushEndpoint(payload.endpoint)
      const targets = requestedEndpoint ? subscriptions.filter((item) => item?.endpoint === requestedEndpoint) : []

      if (targets.length === 0) {
        return reply(400, { error: 'No active push subscription found for this device.' })
      }

      const testPayload = buildTestPushPayload(payload.language === 'ru' ? 'ru' : 'en')
      const result = await sendWebPushToSubscriptions(targets, testPayload)
      if (result.expiredEndpoints.length > 0) {
        await pruneExpiredPushEndpoints(student.id, result.expiredEndpoints)
      }

      return reply(200, { ok: result.sent > 0, sent: result.sent })
    }

    return reply(400, { error: 'Invalid action' })
  } catch (error) {
    console.error('resident-push-preference failed', error)
    return reply(500, { error: 'Push alerts are unavailable right now. Please try again later.' })
  }
}
