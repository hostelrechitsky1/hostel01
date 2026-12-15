import { beforeEach, describe, expect, it, vi } from 'vitest'

const firestore = vi.hoisted(() => ({
  decodeFirestoreDocument: vi.fn((doc) => doc),
  getFirestoreDocument: vi.fn(),
  runFirestoreQueryDocuments: vi.fn(),
}))

const deliveries = vi.hoisted(() => {
  const items = new Map<string, unknown>()
  return {
    items,
    store: {
      setJSON: vi.fn(async (key: string, value: unknown, options: { onlyIfNew: boolean }) => {
        if (options.onlyIfNew && items.has(key)) return { modified: false }
        items.set(key, value)
        return { modified: true }
      }),
      delete: vi.fn(async (key: string) => { items.delete(key) }),
    },
  }
})

const preferences = vi.hoisted(() => ({ getReminderPreference: vi.fn() }))
const emails = vi.hoisted(() => ({ buildReminderEmail: vi.fn(), sendBrevoEmail: vi.fn() }))
const pushSubscriptions = vi.hoisted(() => ({
  isPushConfigured: vi.fn(),
  getStudentPushRecord: vi.fn(),
  pruneExpiredPushEndpoints: vi.fn(),
  listAllPushSubscriptions: vi.fn(),
}))
const pushNotifications = vi.hoisted(() => ({
  buildBookingPushPayload: vi.fn((kind, current, lang) => ({ title: `${kind}:${lang}`, body: current.id })),
  buildWeeklyReleasePushPayload: vi.fn((weekId, lang) => ({ title: `release:${weekId}:${lang}`, body: 'open' })),
  sendWebPushToSubscriptions: vi.fn(),
}))

vi.mock('../_resident-firestore.js', () => firestore)
vi.mock('@netlify/blobs', () => ({ getStore: () => deliveries.store }))
vi.mock('../_reminder-preferences.js', () => preferences)
vi.mock('../_reminder-email.js', () => emails)
vi.mock('../_push-subscriptions.js', () => pushSubscriptions)
vi.mock('../_push-notifications.js', () => pushNotifications)

import {
  dispatchBookingReminders,
  dispatchWeeklyReleasePushReminders,
  getDueWeeklyReleaseReminder,
} from '../_booking-reminders.js'

const booking = {
  id: '2026-09-28_2_16-30',
  studentId: 'resident-1',
  studentName: 'Ayon Silva',
  roomNumber: '52-2',
  machineId: '2',
  date: '2026-09-28',
  startTime: '16:30',
  endTime: '18:00',
  createdAt: 1790590000000,
}

const sampleSub = {
  endpoint: 'https://push.example.com/sub-1',
  expirationTime: null,
  keys: { p256dh: 'key-p256dh', auth: 'key-auth' },
  language: 'en',
}

describe('web push booking & weekly release reminders', () => {
  beforeEach(() => {
    deliveries.items.clear()
    vi.clearAllMocks()
    pushSubscriptions.isPushConfigured.mockReturnValue(true)
    pushSubscriptions.getStudentPushRecord.mockResolvedValue({
      studentId: 'resident-1',
      language: 'en',
      subscriptions: [sampleSub],
    })
    pushSubscriptions.listAllPushSubscriptions.mockResolvedValue([])
    pushNotifications.sendWebPushToSubscriptions.mockResolvedValue({
      sent: 1,
      failed: 0,
      expiredEndpoints: [],
    })
    preferences.getReminderPreference.mockResolvedValue(null)
    firestore.runFirestoreQueryDocuments.mockResolvedValue([booking])
    firestore.getFirestoreDocument.mockResolvedValue(booking)
  })

  it('sends booking start and collect web push reminders even when email reminders are off', async () => {
    const startSummary = await dispatchBookingReminders({ now: new Date('2026-09-28T13:15:00Z') })
    expect(startSummary).toMatchObject({ pushSent: 1, pushSkipped: 0, pushFailed: 0, sent: 0 })
    expect(pushNotifications.buildBookingPushPayload).toHaveBeenCalledWith('start', booking, 'en')
    expect(emails.sendBrevoEmail).not.toHaveBeenCalled()

    const duplicateStart = await dispatchBookingReminders({ now: new Date('2026-09-28T13:15:00Z') })
    expect(duplicateStart).toMatchObject({ pushSent: 0, pushSkipped: 1, pushFailed: 0 })

    const collectSummary = await dispatchBookingReminders({ now: new Date('2026-09-28T14:45:00Z') })
    expect(collectSummary).toMatchObject({ pushSent: 1, pushSkipped: 0, pushFailed: 0 })
    expect(pushNotifications.buildBookingPushPayload).toHaveBeenCalledWith('collect', booking, 'en')
  })

  it('does not send push after a booking is cancelled and prunes expired 410 endpoints', async () => {
    firestore.getFirestoreDocument.mockResolvedValueOnce(null)
    const cancelledSummary = await dispatchBookingReminders({ now: new Date('2026-09-28T13:15:00Z') })
    expect(cancelledSummary).toMatchObject({ pushSent: 0, pushSkipped: 1, pushFailed: 0 })
    expect(pushNotifications.sendWebPushToSubscriptions).not.toHaveBeenCalled()

    firestore.getFirestoreDocument.mockResolvedValue(booking)
    pushNotifications.sendWebPushToSubscriptions.mockResolvedValueOnce({
      sent: 0,
      failed: 0,
      expiredEndpoints: [sampleSub.endpoint],
    })
    const expiredSummary = await dispatchBookingReminders({ now: new Date('2026-09-28T13:15:00Z') })
    expect(expiredSummary).toMatchObject({ pushSent: 0, pushSkipped: 1, pushFailed: 0 })
    expect(pushSubscriptions.pruneExpiredPushEndpoints).toHaveBeenCalledWith('resident-1', [sampleSub.endpoint])
  })

  it('retries a failed device without resending to a device that already received the alert', async () => {
    const anotherDevice = { ...sampleSub, endpoint: 'https://push.example.com/sub-2' }
    pushSubscriptions.getStudentPushRecord.mockResolvedValue({ subscriptions: [sampleSub, anotherDevice] })
    pushNotifications.sendWebPushToSubscriptions
      .mockResolvedValueOnce({ sent: 1, failed: 0, expiredEndpoints: [] })
      .mockResolvedValueOnce({ sent: 0, failed: 1, expiredEndpoints: [] })
    const now = new Date('2026-09-28T13:15:00Z')

    expect(await dispatchBookingReminders({ now })).toMatchObject({ pushSent: 1, pushFailed: 1 })
    pushNotifications.sendWebPushToSubscriptions.mockClear()

    expect(await dispatchBookingReminders({ now })).toMatchObject({ pushSent: 1, pushFailed: 0 })
    expect(pushNotifications.sendWebPushToSubscriptions).toHaveBeenCalledExactlyOnceWith([anotherDevice], expect.any(Object))
  })

  it('triggers Saturday 16:00 Minsk weekly release push 15 minutes early (12:45 UTC) and deduplicates per week', async () => {
    // 2026-12-19 is a Saturday; 12:45 UTC = 15:45 Europe/Minsk (15 min before 16:00 opening)
    const saturday1545Minsk = new Date('2026-12-19T12:45:00Z')
    const due = getDueWeeklyReleaseReminder(saturday1545Minsk.getTime())
    expect(due).not.toBeNull()
    expect(due?.weekId).toBe('2026-W52')

    // Should not fire on Friday or earlier on Saturday
    expect(getDueWeeklyReleaseReminder(Date.parse('2026-12-18T12:45:00Z'))).toBeNull()
    expect(getDueWeeklyReleaseReminder(Date.parse('2026-12-19T12:30:00Z'))).toBeNull()
    expect(getDueWeeklyReleaseReminder(Date.parse('2026-12-19T12:44:59Z'))).toBeNull()

    pushSubscriptions.listAllPushSubscriptions.mockResolvedValue([
      { studentId: 'resident-1', endpoint: sampleSub.endpoint, subscription: sampleSub, language: 'en' },
      { studentId: 'resident-2', endpoint: 'https://push.example.com/sub-2', subscription: { ...sampleSub, endpoint: 'https://push.example.com/sub-2' }, language: 'ru' },
    ])

    const first = await dispatchWeeklyReleasePushReminders({ now: saturday1545Minsk })
    expect(first).toEqual({ due: true, weekId: '2026-W52', sent: 2, skipped: 0, failed: 0 })
    expect(pushNotifications.buildWeeklyReleasePushPayload).toHaveBeenCalledWith('2026-W52', 'en')
    expect(pushNotifications.buildWeeklyReleasePushPayload).toHaveBeenCalledWith('2026-W52', 'ru')

    const second = await dispatchWeeklyReleasePushReminders({ now: saturday1545Minsk })
    expect(second).toEqual({ due: true, weekId: '2026-W52', sent: 0, skipped: 2, failed: 0 })
  })

  it('skips Firestore booking queries during closed overnight Minsk hours', async () => {
    // 00:00 UTC = 03:00 Europe/Minsk (laundry is closed 00:00-09:00)
    const summary = await dispatchBookingReminders({ now: new Date('2026-09-29T00:00:00Z') })
    expect(summary).toMatchObject({ examined: 0, sent: 0, pushSent: 0 })
    expect(firestore.runFirestoreQueryDocuments).not.toHaveBeenCalled()
  })
})
