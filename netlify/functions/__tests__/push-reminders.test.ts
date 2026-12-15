import { beforeEach, describe, expect, it, vi } from 'vitest'

const firestore = vi.hoisted(() => ({
  decodeFirestoreDocument: vi.fn((doc) => doc),
  getFirestoreDocument: vi.fn(),
  listFirestoreCollectionDocuments: vi.fn(),
  runFirestoreQueryDocuments: vi.fn(),
}))

const deliveries = vi.hoisted(() => {
  const items = new Map<string, unknown>()
  return {
    items,
    store: {
      get: vi.fn(async (key: string) => items.get(key) ?? null),
      setJSON: vi.fn(async (key: string, value: unknown, options?: { onlyIfNew?: boolean }) => {
        if (options?.onlyIfNew && items.has(key)) return { modified: false }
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
  buildLowSlotsPushPayload: vi.fn((weekId, remainingSlots, lang) => ({
    title: `low:${weekId}:${remainingSlots}:${lang}`,
    body: 'hurry',
  })),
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
  dispatchLowSlotPushReminders,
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

  describe('low remaining slots push alert', () => {
    // 2026-12-20 is Sunday of week 2026-W51 (2026-12-14..2026-12-20).
    // Saturday 2026-12-19 16:00 Minsk already opened next week 2026-W52 (2026-12-21..2026-12-27).
    // If we use 2026-12-27 (Sunday) at 21:00 Minsk (18:00 UTC), no — releasedWeek would be next week too.
    // Let's check: Saturday 2026-12-19 13:15Z = 16:15 Minsk -> releasedWeek is 2026-W52 (2026-12-21..2026-12-27).
    // Or Sunday 2026-12-27 18:00 Minsk (15:00Z) would be next week; wait: on Sunday 2026-12-20 at 15:00Z (18:00 Minsk)
    // releasedWeek is 2026-W52. Even better: Saturday 2026-12-26 20:00 Minsk? No, let's build all slots on 2026-12-27 with 1 machine!
    // Wait: using a fixed Sunday 2026-12-27 18:00 Minsk before Saturday rush vs during week:
    // On Sunday 2026-12-20 18:00 Minsk (15:00Z): currentWeek = 2026-W51 (ends 2026-12-20), releaseTime = Saturday 2026-12-19 16:00 Minsk,
    // so releasedWeek = 2026-W52 (2026-12-21..2026-12-27).
    // What if now = Saturday 2026-12-19 13:15Z (16:15 Minsk, rush hour) with releasedWeek = 2026-W52?
    // Or Sunday 2026-12-27 15:00Z (18:00 Minsk)? No, Sunday 2026-12-27 ends 2026-W52, so Saturday 2026-12-26 16:00 Minsk released 2026-W53.
    // To get <= 20 future slots on a week without listing 200 bookings, set now = Friday 2026-12-18 19:00 Minsk (16:00Z) on minute :00!
    // On Friday 2026-12-18 19:00 Minsk (16:00Z):
    //   currentWeek = 2026-W51 (2026-12-14..2026-12-20). Release time is Saturday 2026-12-19 16:00 Minsk.
    //   So releasedWeek is STILL 2026-W51!
    //   Remaining days in 2026-W51 after Fri 19:00 are Fri 19:30, 21:00, 22:30 (3), Sat 10 slots, Sun 10 slots = 23 slots per machine!
    //   With 1 active machine -> 23 total future slots! Book 5 slots -> 18 remaining (<= 20)!
    const friday1900Minsk = new Date('2026-12-18T16:00:00Z') // 19:00 Minsk (:00 interval)

    beforeEach(() => {
      firestore.getFirestoreDocument.mockResolvedValue({
        forceCloseBookings: false,
        maintenanceDay: 3,
        slotDurationMinutes: 90,
      })
      firestore.listFirestoreCollectionDocuments.mockResolvedValue([
        { id: '1', status: 'available' },
        { id: '2', status: 'maintenance' },
      ])
    })

    it('alerts only unbooked subscribers when remaining slots <= 20 and caches weekly completion marker', async () => {
      pushSubscriptions.listAllPushSubscriptions.mockResolvedValue([
        { studentId: 'booked-resident', endpoint: 'https://push.example.com/booked', subscription: { ...sampleSub, endpoint: 'https://push.example.com/booked' }, language: 'en' },
        { studentId: 'unbooked-en', endpoint: 'https://push.example.com/unbooked-en', subscription: { ...sampleSub, endpoint: 'https://push.example.com/unbooked-en' }, language: 'en' },
        { studentId: 'unbooked-ru', endpoint: 'https://push.example.com/unbooked-ru', subscription: { ...sampleSub, endpoint: 'https://push.example.com/unbooked-ru' }, language: 'ru' },
      ])
      // 1 active machine has 23 future slots (Fri 19:30/21:00/22:30 + Sat 10 + Sun 10). Booking 5 leaves 18 slots (<= 20).
      firestore.runFirestoreQueryDocuments.mockResolvedValue([
        { id: '2026-12-19_1_09-00', date: '2026-12-19', startTime: '09:00', machineId: '1', studentId: 'booked-resident' },
        { id: '2026-12-19_1_10-30', date: '2026-12-19', startTime: '10:30', machineId: '1', studentId: 'other-1' },
        { id: '2026-12-19_1_12-00', date: '2026-12-19', startTime: '12:00', machineId: '1', studentId: 'other-2' },
        { id: '2026-12-19_1_13-30', date: '2026-12-19', startTime: '13:30', machineId: '1', studentId: 'other-3' },
        { id: '2026-12-19_1_15-00', date: '2026-12-19', startTime: '15:00', machineId: '1', studentId: 'other-4' },
      ])

      const summary = await dispatchLowSlotPushReminders({ now: friday1900Minsk })
      expect(summary).toEqual({ due: true, weekId: '2026-W51', remainingSlots: 18, sent: 2, skipped: 0, failed: 0 })
      expect(pushNotifications.buildLowSlotsPushPayload).toHaveBeenCalledWith('2026-W51', 18, 'en')
      expect(pushNotifications.buildLowSlotsPushPayload).toHaveBeenCalledWith('2026-W51', 18, 'ru')
      expect(pushNotifications.sendWebPushToSubscriptions).toHaveBeenCalledTimes(2)
      expect(deliveries.items.has('low-slots-week-2026-W51')).toBe(true)

      // Next run in the same week should exit at the Blob marker with zero Firestore queries
      vi.clearAllMocks()
      const secondRun = await dispatchLowSlotPushReminders({ now: new Date('2026-12-18T16:30:00Z') })
      expect(secondRun).toMatchObject({ due: false, sent: 0 })
      expect(firestore.getFirestoreDocument).not.toHaveBeenCalled()
      expect(firestore.listFirestoreCollectionDocuments).not.toHaveBeenCalled()
      expect(firestore.runFirestoreQueryDocuments).not.toHaveBeenCalled()
    })

    it('does not send when remaining slots > 20 or bookings are closed', async () => {
      pushSubscriptions.listAllPushSubscriptions.mockResolvedValue([
        { studentId: 'unbooked-en', endpoint: sampleSub.endpoint, subscription: sampleSub, language: 'en' },
      ])
      // 23 future slots remaining (> 20)
      firestore.runFirestoreQueryDocuments.mockResolvedValue([])

      const plentyLeft = await dispatchLowSlotPushReminders({ now: friday1900Minsk })
      expect(plentyLeft).toEqual({ due: false, weekId: '2026-W51', remainingSlots: 23, sent: 0, skipped: 0, failed: 0 })
      expect(pushNotifications.sendWebPushToSubscriptions).not.toHaveBeenCalled()

      firestore.getFirestoreDocument.mockResolvedValueOnce({
        forceCloseBookings: true,
        maintenanceDay: 3,
        slotDurationMinutes: 90,
      })
      const closed = await dispatchLowSlotPushReminders({ now: friday1900Minsk })
      expect(closed).toEqual({ due: false, weekId: '2026-W51', sent: 0, skipped: 0, failed: 0 })
    })

    it('skips Firestore overnight and outside interval minutes, while allowing Saturday opening rush', async () => {
      pushSubscriptions.listAllPushSubscriptions.mockResolvedValue([
        { studentId: 'unbooked-en', endpoint: sampleSub.endpoint, subscription: sampleSub, language: 'en' },
      ])
      firestore.runFirestoreQueryDocuments.mockResolvedValue([])

      // 03:00 Minsk (closed overnight) -> 0 Firestore reads
      expect(await dispatchLowSlotPushReminders({ now: new Date('2026-12-18T00:00:00Z') })).toMatchObject({ due: false, sent: 0 })
      // Friday 10:15 Minsk (off 30-min interval) -> 0 Firestore reads
      expect(await dispatchLowSlotPushReminders({ now: new Date('2026-12-18T07:15:00Z') })).toMatchObject({ due: false, sent: 0 })
      expect(firestore.getFirestoreDocument).not.toHaveBeenCalled()

      // Saturday 16:15 Minsk (rush window) -> checks Firestore
      await dispatchLowSlotPushReminders({ now: new Date('2026-12-19T13:15:00Z') })
      expect(firestore.getFirestoreDocument).toHaveBeenCalledTimes(1)
    })
  })
})
