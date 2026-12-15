import { beforeEach, describe, expect, it, vi } from 'vitest'

const preferences = vi.hoisted(() => ({ verifyResidentIdentity: vi.fn() }))
const pushSubscriptions = vi.hoisted(() => ({
  getStudentPushStatus: vi.fn(),
  getStudentPushRecord: vi.fn(),
  isPushConfigured: vi.fn(),
  normalizePushEndpoint: vi.fn((endpoint) => endpoint?.startsWith('https://') ? endpoint : null),
  validatePushSubscription: vi.fn((sub) => (sub?.endpoint?.startsWith('https://') ? sub : null)),
  upsertStudentPushSubscription: vi.fn(),
  removeStudentPushSubscription: vi.fn(),
  pruneExpiredPushEndpoints: vi.fn(),
}))
const pushNotifications = vi.hoisted(() => ({
  buildTestPushPayload: vi.fn((lang) => ({ title: `test:${lang}` })),
  sendWebPushToSubscriptions: vi.fn(),
}))

vi.mock('../_reminder-preferences.js', () => preferences)
vi.mock('../_push-subscriptions.js', () => pushSubscriptions)
vi.mock('../_push-notifications.js', () => pushNotifications)

import handler from '../resident-push-preference.js'

const post = (body: object) => handler(new Request('https://example.netlify.app/.netlify/functions/resident-push-preference', {
  method: 'POST',
  body: JSON.stringify(body),
  headers: { 'Content-Type': 'application/json' },
}))

const validSubscription = {
  endpoint: 'https://push.example.com/device-1',
  keys: { p256dh: 'abc', auth: 'def' },
}

describe('resident push preference endpoint', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    preferences.verifyResidentIdentity.mockResolvedValue({ id: 'resident-1' })
    pushSubscriptions.isPushConfigured.mockReturnValue(true)
    pushSubscriptions.getStudentPushStatus.mockResolvedValue({
      configured: true,
      vapidPublicKey: 'pub-key',
      enabled: true,
      deviceSubscribed: true,
      deviceCount: 1,
    })
    pushSubscriptions.getStudentPushRecord.mockResolvedValue({
      studentId: 'resident-1',
      subscriptions: [validSubscription],
    })
    pushNotifications.sendWebPushToSubscriptions.mockResolvedValue({
      sent: 1,
      failed: 0,
      expiredEndpoints: [],
    })
  })

  it('rejects unrecognized resident credentials', async () => {
    preferences.verifyResidentIdentity.mockResolvedValue(null)
    const response = await post({ action: 'status', studentId: 'unknown', roomNumber: '52-2' })
    expect(response.status).toBe(403)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
  })

  it('handles status, subscribe, test, and unsubscribe actions', async () => {
    const statusRes = await post({ action: 'status', studentId: 'resident-1', roomNumber: '52-2', endpoint: validSubscription.endpoint })
    expect(statusRes.status).toBe(200)
    expect(pushSubscriptions.getStudentPushStatus).toHaveBeenCalledWith('resident-1', validSubscription.endpoint)

    const subscribeRes = await post({
      action: 'subscribe',
      studentId: 'resident-1',
      roomNumber: '52-2',
      subscription: validSubscription,
      language: 'ru',
    })
    expect(subscribeRes.status).toBe(200)
    expect(pushSubscriptions.upsertStudentPushSubscription).toHaveBeenCalledWith('resident-1', validSubscription, 'ru')

    const testRes = await post({
      action: 'test',
      studentId: 'resident-1',
      roomNumber: '52-2',
      endpoint: validSubscription.endpoint,
      language: 'ru',
    })
    expect(testRes.status).toBe(200)
    expect(await testRes.json()).toEqual({ ok: true, sent: 1 })
    expect(pushNotifications.buildTestPushPayload).toHaveBeenCalledWith('ru')

    const unsubRes = await post({
      action: 'unsubscribe',
      studentId: 'resident-1',
      roomNumber: '52-2',
      endpoint: validSubscription.endpoint,
    })
    expect(unsubRes.status).toBe(200)
    expect(pushSubscriptions.removeStudentPushSubscription).toHaveBeenCalledWith('resident-1', validSubscription.endpoint)
  })

  it('rejects invalid push subscriptions', async () => {
    const response = await post({
      action: 'subscribe',
      studentId: 'resident-1',
      roomNumber: '52-2',
      subscription: { endpoint: 'http://insecure.example.com' },
    })
    expect(response.status).toBe(400)
    expect(pushSubscriptions.upsertStudentPushSubscription).not.toHaveBeenCalled()
  })

  it('requires a current device endpoint to unsubscribe or send a test', async () => {
    const resident = { studentId: 'resident-1', roomNumber: '52-2' }
    expect((await post({ ...resident, action: 'unsubscribe' })).status).toBe(400)
    expect((await post({ ...resident, action: 'test' })).status).toBe(400)
    expect(pushSubscriptions.removeStudentPushSubscription).not.toHaveBeenCalled()
    expect(pushNotifications.sendWebPushToSubscriptions).not.toHaveBeenCalled()
  })
})
