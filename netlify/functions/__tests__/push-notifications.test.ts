import { describe, expect, it } from 'vitest'
import { buildLowSlotsPushPayload, buildTestPushPayload } from '../_push-notifications.js'

describe('push notification payload copy', () => {
  it('formats low remaining slots alerts in English and Russian with proper pluralization', () => {
    expect(buildLowSlotsPushPayload('2026-W51', 1, 'en')).toEqual({
      title: 'Only 1 laundry slot left!',
      body: 'Slots are filling up fast. Open HostelOne now to book your wash before they are gone.',
      url: '/book',
      tag: 'low-slots-2026-W51',
    })
    expect(buildLowSlotsPushPayload('2026-W51', 12, 'en').title).toBe('Only 12 laundry slots left!')

    expect(buildLowSlotsPushPayload('2026-W51', 1, 'ru').title).toBe('Остался всего 1 слот!')
    expect(buildLowSlotsPushPayload('2026-W51', 2, 'ru').title).toBe('Осталось всего 2 слота!')
    expect(buildLowSlotsPushPayload('2026-W51', 5, 'ru').title).toBe('Осталось всего 5 слотов!')
    expect(buildLowSlotsPushPayload('2026-W51', 12, 'ru').title).toBe('Осталось всего 12 слотов!')
  })

  it('keeps test notification copy general without exposing internal trigger timings', () => {
    const en = buildTestPushPayload('en')
    const ru = buildTestPushPayload('ru')

    expect(en.body).not.toMatch(/15 min|Saturday 16:00/i)
    expect(ru.body).not.toMatch(/15 мин|16:00/i)
  })
})
