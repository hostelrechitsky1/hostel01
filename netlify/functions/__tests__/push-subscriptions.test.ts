import { beforeEach, describe, expect, it, vi } from 'vitest'
import { generateVAPIDKeys } from 'web-push'

const blobs = vi.hoisted(() => ({
  getWithMetadata: vi.fn(),
  setJSON: vi.fn(),
}))
vi.mock('@netlify/blobs', () => ({ getStore: () => blobs }))

import {
  normalizePushEndpoint,
  removeStudentPushSubscription,
  validatePushSubscription,
} from '../_push-subscriptions.js'

describe('push subscription storage', () => {
  const first = 'https://fcm.googleapis.com/fcm/send/device-a'
  const second = 'https://web.push.apple.com/device-b'

  beforeEach(() => vi.resetAllMocks())

  it('accepts supported push services with browser-format keys', () => {
    const keys = { p256dh: generateVAPIDKeys().publicKey, auth: Buffer.alloc(16).toString('base64url') }

    expect(validatePushSubscription({ endpoint: first, keys })).toMatchObject({ endpoint: first, keys })
    expect(validatePushSubscription({ endpoint: second, keys })).toMatchObject({ endpoint: second, keys })
    expect(validatePushSubscription({ endpoint: first, keys: { ...keys, auth: 'short' } })).toBeNull()
    expect(normalizePushEndpoint('https://localhost/push')).toBeNull()
    expect(normalizePushEndpoint('https://fcm.googleapis.com.example.test/push')).toBeNull()
    expect(normalizePushEndpoint('https://fcm.googleapis.com:8443/push')).toBeNull()
  })

  it('retries a conflicting write without removing a newly enabled device', async () => {
    blobs.getWithMetadata
      .mockResolvedValueOnce({ etag: 'before', data: { subscriptions: [{ endpoint: first }] } })
      .mockResolvedValueOnce({ etag: 'after', data: { subscriptions: [{ endpoint: first }, { endpoint: second }] } })
    blobs.setJSON.mockResolvedValueOnce({ modified: false }).mockResolvedValueOnce({ modified: true })

    await removeStudentPushSubscription('resident', first)

    expect(blobs.setJSON).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({ subscriptions: [{ endpoint: second }] }),
      { onlyIfMatch: 'after' },
    )
  })
})
