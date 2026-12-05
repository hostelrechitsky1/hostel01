import { beforeEach, expect, it, vi } from 'vitest'

const firestore = vi.hoisted(() => ({
  commitFirestoreWrites: vi.fn(),
  getFirestoreDocument: vi.fn(),
}))
const verifyResidentIdentity = vi.hoisted(() => vi.fn())

vi.mock('../_reminder-preferences.js', () => ({ verifyResidentIdentity }))
vi.mock('../_resident-firestore.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../_resident-firestore.js')>(),
  ...firestore,
  getFirestoreDocumentName: (collection: string, id: string) => `${collection}/${id}`,
}))

import { handler } from '../resident-cancel-booking.js'

const bookingId = '2099-12-07_3_19-00'
const studentId = 'resident-1'
const limitId = 'resident-1_2099-W49'
const createdAt = 100
const booking = {
  name: `bookings/${bookingId}`,
  updateTime: '2099-12-01T12:00:00.123456Z',
  fields: {
    studentId: { stringValue: studentId },
    weekId: { stringValue: '2099-W49' },
    date: { stringValue: '2099-12-07' },
    startTime: { stringValue: '19:00' },
    createdAt: { integerValue: String(createdAt) },
  },
}
const limit = {
  name: `bookingLimits/${limitId}`,
  updateTime: booking.updateTime,
  fields: { bookingId: { stringValue: bookingId } },
}
const request = (overrides = {}) => handler({
  httpMethod: 'POST',
  body: JSON.stringify({ bookingId, studentId, createdAt, roomNumber: '52-3', pin: '123', ...overrides }),
})

beforeEach(() => {
  vi.resetAllMocks()
  verifyResidentIdentity.mockResolvedValue({ id: studentId, roomNumber: '52-3', pin: '123' })
  firestore.getFirestoreDocument.mockImplementation(async (collection) => collection === 'bookings' ? booking : limit)
})

it('rejects a cancellation without verified room credentials', async () => {
  verifyResidentIdentity.mockResolvedValue(null)

  const result = await request({ pin: '000' })
  expect(result.statusCode).toBe(403)
  expect(firestore.commitFirestoreWrites).not.toHaveBeenCalled()
})

it('rejects cancellation of another resident’s booking after PIN verification', async () => {
  firestore.getFirestoreDocument.mockResolvedValueOnce({
    ...booking,
    fields: { ...booking.fields, studentId: { stringValue: 'resident-2' } },
  })

  const result = await request()
  expect(result.statusCode).toBe(403)
  expect(JSON.parse(result.body)).toMatchObject({ errorCode: 'not_allowed' })
  expect(firestore.commitFirestoreWrites).not.toHaveBeenCalled()
})

it('rejects a cancellation for an older reservation of the same slot', async () => {
  const result = await request({ createdAt: createdAt - 1 })
  expect(result.statusCode).toBe(409)
  expect(JSON.parse(result.body)).toMatchObject({ errorCode: 'booking_changed' })
  expect(firestore.commitFirestoreWrites).not.toHaveBeenCalled()
})

it('removes only the booking and matching limit versions in one commit', async () => {
  expect((await request()).statusCode).toBe(200)
  expect(firestore.commitFirestoreWrites).toHaveBeenCalledExactlyOnceWith([
    { delete: booking.name, currentDocument: { updateTime: booking.updateTime } },
    { delete: limit.name, currentDocument: { updateTime: limit.updateTime } },
  ])
})

it('reports a conflict if the slot is booked again before the commit', async () => {
  firestore.commitFirestoreWrites.mockRejectedValue(new Error('Booking version changed'))
  firestore.getFirestoreDocument
    .mockResolvedValueOnce(booking)
    .mockResolvedValueOnce(limit)
    .mockResolvedValueOnce({ ...booking, updateTime: '2099-12-01T12:01:00.123456Z' })

  const result = await request()
  expect(result.statusCode).toBe(409)
  expect(JSON.parse(result.body)).toMatchObject({ errorCode: 'booking_changed' })
  expect(firestore.commitFirestoreWrites).toHaveBeenCalledOnce()
})
