import { beforeEach, describe, expect, it, vi } from 'vitest'

const appInstalls = vi.hoisted(() => ({
  getInstalledAppResidents: vi.fn(),
  recordResidentAppInstall: vi.fn(),
}))
const preferences = vi.hoisted(() => ({ verifyResidentIdentity: vi.fn() }))
const firestore = vi.hoisted(() => ({ getFirestoreDocument: vi.fn() }))

vi.mock('../_app-installs.js', () => appInstalls)
vi.mock('../_reminder-preferences.js', () => preferences)
vi.mock('../_resident-firestore.js', () => firestore)

import managerHandler from '../manager-app-installs.js'
import residentHandler from '../resident-app-install.js'

const getManager = (headers?: HeadersInit) => managerHandler(new Request('https://example.netlify.app/.netlify/functions/manager-app-installs', {
  headers,
}))
const managerIdentity = { Authorization: 'Bearer a.b.c', 'X-Manager-Email': 'manager@example.com' }

const postResident = (body: object) => residentHandler(new Request('https://example.netlify.app/.netlify/functions/resident-app-install', {
  method: 'POST',
  body: JSON.stringify(body),
  headers: { 'Content-Type': 'application/json' },
}))

describe('manager & resident app installs endpoints', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    preferences.verifyResidentIdentity.mockResolvedValue({ id: 'resident-1', roomNumber: '52-2' })
    firestore.getFirestoreDocument.mockResolvedValue({ fields: { role: { stringValue: 'booking-manager' } } })
    appInstalls.recordResidentAppInstall.mockResolvedValue({ studentId: 'resident-1', platform: 'ios' })
    appInstalls.getInstalledAppResidents.mockResolvedValue([
      { studentId: 'resident-1', platform: 'ios', installedAt: 1797336000000, pushEnabled: true },
    ])
  })

  it('records resident app installation and rejects invalid credentials', async () => {
    const okRes = await postResident({
      studentId: 'resident-1',
      roomNumber: '52-2',
      pin: '123',
      platform: 'ios',
      source: 'standalone',
    })
    expect(okRes.status).toBe(200)
    expect(await okRes.json()).toEqual({ ok: true })
    expect(appInstalls.recordResidentAppInstall).toHaveBeenCalledWith('resident-1', {
      platform: 'ios',
      source: 'standalone',
    })

    preferences.verifyResidentIdentity.mockResolvedValueOnce(null)
    const badRes = await postResident({ studentId: 'bad', roomNumber: '00' })
    expect(badRes.status).toBe(403)
  })

  it('uses the signed-in manager’s Firestore role without any resident PINs', async () => {
    const response = await getManager(managerIdentity)
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(appInstalls.getInstalledAppResidents).toHaveBeenCalledWith()
    expect(firestore.getFirestoreDocument).toHaveBeenCalledWith('bookingManagers', 'manager@example.com', ['role'], { idToken: 'a.b.c' })
    expect(await response.json()).toEqual({
      installs: [{ studentId: 'resident-1', platform: 'ios', installedAt: 1797336000000, pushEnabled: true }],
    })

  })

  it('rejects missing or unauthorized identities before reading install data', async () => {
    expect((await getManager()).status).toBe(401)
    firestore.getFirestoreDocument.mockResolvedValueOnce(null)
    expect((await getManager(managerIdentity)).status).toBe(403)
    expect(appInstalls.getInstalledAppResidents).not.toHaveBeenCalled()
  })
})
