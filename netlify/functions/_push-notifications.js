import { sendNotification } from 'web-push'
import { SLOT_DAY_END_LABEL, SLOT_DAY_END_TIME } from '../../shared/daily-slot-schedule.js'
import { getVapidConfig, validatePushSubscription } from './_push-subscriptions.js'

const formatBookingMachine = (booking, isRussian) => (
  booking.machineName || (isRussian ? `Машина ${booking.machineId}` : `Machine ${booking.machineId}`)
)

const formatEndTime = (endTime) => (
  endTime === SLOT_DAY_END_TIME ? SLOT_DAY_END_LABEL : endTime
)

export const buildBookingPushPayload = (kind, booking, language = 'en') => {
  if (kind !== 'start' && kind !== 'collect') {
    throw new Error('Unknown push reminder type')
  }

  const isRussian = language === 'ru'
  const machine = formatBookingMachine(booking, isRussian)
  const endTime = formatEndTime(booking.endTime)
  const roomSuffix = booking.roomNumber
    ? (isRussian ? ` · Комната ${booking.roomNumber}` : ` · Room ${booking.roomNumber}`)
    : ''

  if (kind === 'start') {
    return {
      title: isRussian ? 'Стирка начинается через 15 мин' : 'Laundry starts in 15 min',
      body: isRussian
        ? `${machine} в ${booking.startTime} (${booking.startTime}–${endTime})${roomSuffix}. Возьмите вещи и средство.`
        : `${machine} at ${booking.startTime} (${booking.startTime}–${endTime})${roomSuffix}. Bring your clothes on time.`,
      url: '/book?status=1',
      tag: `booking-start-${booking.id}`,
    }
  }

  return {
    title: isRussian ? 'Заберите вещи через 15 мин' : 'Collect laundry in 15 min',
    body: isRussian
      ? `Слот на ${machine} заканчивается в ${endTime}${roomSuffix}. Пожалуйста, освободите машину вовремя.`
      : `Your ${machine} slot ends at ${endTime}${roomSuffix}. Please collect your clothes on time.`,
    url: '/book?status=1',
    tag: `booking-collect-${booking.id}`,
  }
}

export const buildWeeklyReleasePushPayload = (weekId, language = 'en') => {
  const isRussian = language === 'ru'
  return {
    title: isRussian ? 'Открытие слотов через 15 минут' : 'Next week slots open in 15 min',
    body: isRussian
      ? 'Запись на следующую неделю откроется сегодня в 16:00 по Минску. Откройте HostelOne, чтобы успеть занять слот.'
      : 'Weekly laundry bookings open at 16:00 Minsk time. Open HostelOne to pick your slot.',
    url: '/book',
    tag: `weekly-release-${weekId}`,
  }
}

export const buildTestPushPayload = (language = 'en') => {
  const isRussian = language === 'ru'
  return {
    title: isRussian ? 'HostelOne: уведомления работают!' : 'HostelOne alerts are active!',
    body: isRussian
      ? 'Вы будете получать напоминания за 15 мин до начала и конца стирки, а также перед открытием записи в субботу в 16:00.'
      : 'You will get alerts 15 min before laundry starts/ends and before Saturday 16:00 booking opens.',
    url: '/',
    tag: 'hostelone-test',
  }
}

export const sendWebPushToSubscriptions = async (subscriptions, payload) => {
  if (!Array.isArray(subscriptions) || subscriptions.length === 0) {
    return { sent: 0, failed: 0, expiredEndpoints: [] }
  }

  const { publicKey, privateKey, subject } = getVapidConfig()
  if (!publicKey || !privateKey) {
    throw new Error('VAPID keys are not configured')
  }

  const serializedPayload = JSON.stringify(payload)

  const outcomes = await Promise.allSettled(
    subscriptions.map(async (subscription) => {
      const validated = validatePushSubscription(subscription)
      if (!validated) return false
      await sendNotification(validated, serializedPayload, {
        TTL: 900,
        urgency: 'high',
        timeout: 5000,
        vapidDetails: { subject, publicKey, privateKey },
      })
      return true
    })
  )

  let sent = 0
  let failed = 0
  const expiredEndpoints = []

  outcomes.forEach((outcome, index) => {
    if (outcome.status === 'fulfilled') {
      if (outcome.value) sent += 1
      else if (subscriptions[index]?.endpoint) expiredEndpoints.push(subscriptions[index].endpoint)
      return
    }

    const statusCode = outcome.reason?.statusCode
    if (statusCode === 404 || statusCode === 410) {
      const endpoint = subscriptions[index]?.endpoint
      if (endpoint) expiredEndpoints.push(endpoint)
      return
    }

    failed += 1
  })

  return { sent, failed, expiredEndpoints }
}
