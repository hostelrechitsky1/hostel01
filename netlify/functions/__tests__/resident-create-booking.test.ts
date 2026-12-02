import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const firestore = vi.hoisted(() => ({
  commitFirestoreWrites: vi.fn(),
  getFirestoreDocument: vi.fn(),
}))

vi.mock('../_resident-firestore.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../_resident-firestore.js')>(),
  ...firestore,
  encodeFirestoreDocument: vi.fn((_collection, id, data) => ({ id, data })),
}))

import { handler } from '../resident-create-booking.js'

const nextWeekBooking = {
  studentId: 'student-1', machineId: '2', date: '2026-12-07',
  startTime: '21:00', endTime: '22:30', weekId: '2026-W50', createdAt: 1,
}

const book = (changes: Record<string, unknown> = {}) => handler({
  httpMethod: 'POST', body: JSON.stringify({ ...nextWeekBooking, ...changes }),
})

describe('student booking release', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-05T12:59:59Z'))
    firestore.getFirestoreDocument.mockResolvedValue(null)
    firestore.commitFirestoreWrites.mockResolvedValue(undefined)
  })

  afterEach(() => vi.useRealTimers())

  it('rejects the next week at 15:59:59 without reading or writing Firestore', async () => {
    const response = await book({ createdAt: Date.parse('2026-12-05T13:00:00Z') })

    expect(response.statusCode).toBe(403)
    expect(JSON.parse(response.body)).toMatchObject({ errorCode: 'week_not_open' })
    expect(firestore.getFirestoreDocument).not.toHaveBeenCalled()
    expect(firestore.commitFirestoreWrites).not.toHaveBeenCalled()
  })

  it('checks the slot date as well as the claimed week', async () => {
    expect((await book({ weekId: '2026-W49' })).statusCode).toBe(403)
    expect(firestore.commitFirestoreWrites).not.toHaveBeenCalled()
  })

  it('continues accepting slots in the previously released week until the switch', async () => {
    expect((await book({ date: '2026-12-05', weekId: '2026-W49' })).statusCode).toBe(200)
    expect(firestore.commitFirestoreWrites).toHaveBeenCalledOnce()
  })

  it('opens next week at exactly 16:00 and records server time', async () => {
    const release = new Date('2026-12-05T13:00:00Z')
    vi.setSystemTime(release)

    const response = await book()

    expect(response.statusCode).toBe(200)
    expect(JSON.parse(response.body)).toMatchObject({ booking: {
      id: '2026-12-07_2_21-00', weekId: '2026-W50', createdAt: release.getTime(),
    } })
    expect(firestore.commitFirestoreWrites).toHaveBeenCalledOnce()
  })

  it('honors the emergency closure after the release', async () => {
    vi.setSystemTime(new Date('2026-12-05T13:00:00Z'))
    firestore.getFirestoreDocument.mockResolvedValue({ fields: { forceCloseBookings: { booleanValue: true } } })

    expect((await book()).statusCode).toBe(403)
    expect(firestore.commitFirestoreWrites).not.toHaveBeenCalled()
  })

  it('opens only evening slots on Wednesday and ends the final slot at midnight', async () => {
    vi.setSystemTime(new Date('2026-12-05T13:00:00Z'))
    firestore.getFirestoreDocument.mockResolvedValue({ fields: {
      maintenanceDay: { integerValue: '3' }, slotDurationMinutes: { integerValue: '60' },
    } })

    expect((await book({ date: '2026-12-09', startTime: '19:00' })).statusCode).toBe(409)
    expect((await book({ date: '2026-12-09', startTime: '23:30' })).statusCode).toBe(409)
    expect(firestore.commitFirestoreWrites).not.toHaveBeenCalled()

    const evening = await book({ date: '2026-12-09', startTime: '23:00' })
    expect(evening.statusCode).toBe(200)
    expect(JSON.parse(evening.body)).toMatchObject({ booking: { startTime: '23:00', endTime: '24:00' } })

    const weekday = await book({ date: '2026-12-10', startTime: '23:00' })
    expect(weekday.statusCode).toBe(200)
    expect(JSON.parse(weekday.body)).toMatchObject({ booking: { startTime: '23:00', endTime: '24:00' } })
  })
})
