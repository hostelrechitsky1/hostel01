import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Bell, BellOff, BellRing, CheckCircle2, Send, Smartphone, X } from 'lucide-react';
import type { Student } from '../types';
import type { ResidentPortalLanguage } from '../utils/residentPortalLanguage';
import { readBrowserStorage, writeBrowserStorage } from '../utils/browserStorage';
import { detectInstallPlatform, isStandaloneMode } from '../utils/pwaInstall';
import {
  getExistingPushSubscription,
  isWebPushSupported,
  subscribeBrowserPush,
} from '../utils/pushNotifications';
import './DashboardPushReminders.css';

type PushStatus = {
  configured: boolean;
  vapidPublicKey: string;
  enabled: boolean;
  deviceSubscribed: boolean;
  deviceCount: number;
};

type PushAction = 'status' | 'subscribe' | 'unsubscribe' | 'test';

const CACHE_PREFIX = 'hostel_push_status_v1:';
const PUSH_WELCOME_SEEN_PREFIX = 'hostel_push_welcome_seen_v1:';
const PUSH_OPTED_OUT_PREFIX = 'hostel_push_opted_out_v1:';

const readCachedStatus = (studentId: string): PushStatus | null => {
  try {
    const raw = window.sessionStorage.getItem(`${CACHE_PREFIX}${studentId}`);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const candidate = parsed as Partial<PushStatus>;
    if (
      typeof candidate.configured !== 'boolean'
      || typeof candidate.vapidPublicKey !== 'string'
      || typeof candidate.enabled !== 'boolean'
      || typeof candidate.deviceSubscribed !== 'boolean'
      || typeof candidate.deviceCount !== 'number'
    ) {
      return null;
    }
    return {
      configured: candidate.configured,
      vapidPublicKey: candidate.vapidPublicKey,
      enabled: candidate.enabled,
      deviceSubscribed: candidate.deviceSubscribed,
      deviceCount: candidate.deviceCount,
    };
  } catch {
    return null;
  }
};

const cacheStatus = (studentId: string, status: PushStatus) => {
  try {
    window.sessionStorage.setItem(`${CACHE_PREFIX}${studentId}`, JSON.stringify(status));
  } catch {
    /* Push reminders still work when browser storage is unavailable. */
  }
};

const requestPushPreference = async <T = PushStatus>(
  student: Student,
  action: PushAction,
  extra?: {
    endpoint?: string | null;
    subscription?: PushSubscriptionJSON;
    language?: ResidentPortalLanguage;
  },
): Promise<T> => {
  const response = await fetch('/.netlify/functions/resident-push-preference', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action,
      studentId: student.id,
      roomNumber: student.roomNumber,
      pin: student.pin,
      ...extra,
    }),
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.error || 'Request failed');
  }
  return result as T;
};

const labels = {
  en: {
    title: 'Instant phone alerts',
    badge: 'Push',
    description: 'Get alerted 15 min before your wash starts, 15 min before it ends, and 15 min before Saturday 16:00 bookings open.',
    loading: 'Checking notification status…',
    inAppTitle: 'Open in Safari or Chrome first',
    inAppBody: 'In-app browsers (Telegram, WhatsApp) block push alerts. Open HostelOne in Safari or Chrome to turn them on.',
    iosInstallTitle: 'Add to Home Screen to enable alerts',
    iosInstallBody: 'iPhone requires adding HostelOne to your Home Screen from Safari before push notifications can work.',
    openInstallGuide: 'How to add to Home Screen',
    unsupported: 'Push alerts are not supported in this browser. You can still use email reminders below.',
    deniedTitle: 'Notifications are blocked',
    deniedBody: 'Allow notifications for HostelOne in your browser or phone Settings, then tap retry.',
    retry: 'Check again',
    enable: 'Turn on push alerts',
    enabling: 'Enabling…',
    active: 'Push alerts are on',
    activeDetail: 'Alerts active on this device',
    sendTest: 'Send test',
    sendingTest: 'Sending…',
    testSent: 'Test alert sent!',
    turnOff: 'Turn off',
    failed: 'Push alerts are unavailable right now. Please try again.',
    permissionDismissed: 'Please allow notifications when your browser asks so we can alert you.',
    welcomeTitle: 'Enable laundry alerts',
    welcomeBody: 'Get notified 15 min before your wash starts & ends, and 15 min before Saturday 16:00 bookings open.',
    welcomeEnable: 'Enable Alerts',
    welcomeLater: 'Not now',
    welcomeClose: 'Close',
  },
  ru: {
    title: 'Мгновенные push-уведомления',
    badge: 'Push',
    description: 'Напоминания за 15 мин до начала и конца стирки, а также за 15 мин до открытия записи в субботу в 16:00.',
    loading: 'Проверяем статус уведомлений…',
    inAppTitle: 'Откройте в Safari или Chrome',
    inAppBody: 'Встроенные браузеры (Telegram, WhatsApp) блокируют уведомления. Откройте HostelOne в Safari или Chrome.',
    iosInstallTitle: 'Добавьте на экран «Домой»',
    iosInstallBody: 'На iPhone push-уведомления работают только после добавления HostelOne на экран «Домой» через Safari.',
    openInstallGuide: 'Как добавить на экран',
    unsupported: 'Этот браузер не поддерживает push-уведомления. Вы можете использовать напоминания на email ниже.',
    deniedTitle: 'Уведомления заблокированы',
    deniedBody: 'Разрешите уведомления для HostelOne в настройках браузера или телефона и проверьте снова.',
    retry: 'Проверить',
    enable: 'Включить push-уведомления',
    enabling: 'Включаем…',
    active: 'Push-уведомления включены',
    activeDetail: 'Уведомления активны на этом устройстве',
    sendTest: 'Проверить',
    sendingTest: 'Отправка…',
    testSent: 'Тестовое уведомление отправлено!',
    turnOff: 'Отключить',
    failed: 'Push-уведомления сейчас недоступны. Попробуйте позже.',
    permissionDismissed: 'Разрешите уведомления в запросе браузера, чтобы получать напоминания.',
    welcomeTitle: 'Включите уведомления о стирке',
    welcomeBody: 'Получайте напоминания за 15 мин до начала и конца стирки, а также за 15 мин до открытия записи в субботу в 16:00.',
    welcomeEnable: 'Включить уведомления',
    welcomeLater: 'Не сейчас',
    welcomeClose: 'Закрыть',
  },
};

export default function DashboardPushReminders({
  student,
  language,
  onOpenInstallGuide,
}: {
  student: Student;
  language: ResidentPortalLanguage;
  onOpenInstallGuide: () => void;
}) {
  const t = labels[language];
  const platform = useMemo(() => detectInstallPlatform(), []);
  const standalone = isStandaloneMode();
  const pushSupported = isWebPushSupported();
  const [status, setStatus] = useState<PushStatus | null>(() => readCachedStatus(student.id));
  const [loading, setLoading] = useState(() => !readCachedStatus(student.id));
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testNotice, setTestNotice] = useState('');
  const [error, setError] = useState('');
  const [permissionState, setPermissionState] = useState<NotificationPermission>(() => (
    typeof window !== 'undefined' && 'Notification' in window ? Notification.permission : 'default'
  ));
  const [welcomeReady, setWelcomeReady] = useState(false);
  const [welcomeDismissed, setWelcomeDismissed] = useState(false);
  const welcomeDialogRef = useRef<HTMLDialogElement>(null);
  const welcomeTitleId = useId();
  const requestVersion = useRef(0);
  const mutatingRef = useRef(false);
  const autoSubscribeAttemptedRef = useRef<string | null>(null);
  const lastSyncedLanguageRef = useRef<ResidentPortalLanguage>(language);
  const welcomeStorageKey = `${PUSH_WELCOME_SEEN_PREFIX}${student.id}`;
  const optedOutStorageKey = `${PUSH_OPTED_OUT_PREFIX}${student.id}`;

  const showWelcomeDialog = (
    welcomeReady
    && !welcomeDismissed
    && standalone
    && Boolean(status?.configured && !status.deviceSubscribed && status.vapidPublicKey)
    && pushSupported
    && permissionState === 'default'
    && !platform.isInAppBrowser
    && readBrowserStorage('local', welcomeStorageKey) !== '1'
  );

  useEffect(() => {
    let active = true;

    const refresh = async () => {
      if (mutatingRef.current) return;
      const version = ++requestVersion.current;

      if (typeof window !== 'undefined' && 'Notification' in window) {
        setPermissionState(Notification.permission);
      }

      try {
        const existingSub = await getExistingPushSubscription();
        const nextStatus = await requestPushPreference(student, 'status', {
          endpoint: existingSub?.endpoint ?? null,
        });
        if (active && version === requestVersion.current) {
          cacheStatus(student.id, nextStatus);
          setStatus(nextStatus);
          setError('');
          setLoading(false);
        }
      } catch {
        if (active && version === requestVersion.current) {
          if (!readCachedStatus(student.id)) {
            setError(t.failed);
          }
          setLoading(false);
        }
      }
    };

    void refresh();
    const handleFocus = () => {
      void refresh();
    };
    window.addEventListener('focus', handleFocus);
    return () => {
      active = false;
      window.removeEventListener('focus', handleFocus);
    };
  }, [student, t.failed]);

  // Keep the backend language preference aligned when the resident switches language.
  useEffect(() => {
    if (lastSyncedLanguageRef.current === language) return;
    lastSyncedLanguageRef.current = language;
    if (!status?.configured || !status.deviceSubscribed || mutatingRef.current) return;

    void getExistingPushSubscription().then((existingSub) => {
      if (!existingSub) return;
      return requestPushPreference(student, 'subscribe', {
        subscription: existingSub.toJSON(),
        language,
      }).then((nextStatus) => {
        cacheStatus(student.id, nextStatus);
        setStatus(nextStatus);
      });
    }).catch(() => undefined);
  }, [language, status?.configured, status?.deviceSubscribed, student]);

  // Prompt standalone Home Screen residents once on first visit to enable push alerts.
  useEffect(() => {
    if (
      !standalone
      || !status?.configured
      || status.deviceSubscribed
      || !status.vapidPublicKey
      || !pushSupported
      || permissionState !== 'default'
      || platform.isInAppBrowser
      || readBrowserStorage('local', welcomeStorageKey) === '1'
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      if (document.querySelector('.laundry-hours-notice[open], dialog[open]')) {
        return;
      }
      setWelcomeReady(true);
    }, 600);

    return () => window.clearTimeout(timer);
  }, [
    permissionState,
    platform.isInAppBrowser,
    pushSupported,
    standalone,
    status?.configured,
    status?.deviceSubscribed,
    status?.vapidPublicKey,
    welcomeStorageKey,
  ]);

  // Silently re-subscribe if permission is already granted and the user didn't turn off alerts.
  useEffect(() => {
    if (
      !status?.configured
      || status.deviceSubscribed
      || !status.vapidPublicKey
      || !pushSupported
      || permissionState !== 'granted'
      || busy
      || mutatingRef.current
      || readBrowserStorage('local', optedOutStorageKey) === '1'
      || autoSubscribeAttemptedRef.current === student.id
    ) {
      return;
    }

    autoSubscribeAttemptedRef.current = student.id;
    let active = true;
    const vapidKey = status.vapidPublicKey;

    const autoSubscribe = async () => {
      try {
        const subscription = await subscribeBrowserPush(vapidKey);
        const nextStatus = await requestPushPreference(student, 'subscribe', {
          subscription,
          language,
        });
        if (active) {
          cacheStatus(student.id, nextStatus);
          setStatus(nextStatus);
        }
      } catch {
        // Ignore silent auto-subscribe failures; the resident can still tap Enable manually.
      }
    };

    void autoSubscribe();
    return () => {
      active = false;
    };
  }, [
    busy,
    language,
    optedOutStorageKey,
    permissionState,
    pushSupported,
    status?.configured,
    status?.deviceSubscribed,
    status?.vapidPublicKey,
    student,
  ]);

  useEffect(() => {
    const dialog = welcomeDialogRef.current;
    if (!dialog) return;

    if (showWelcomeDialog) {
      if (!dialog.open) {
        if (typeof dialog.showModal === 'function') {
          dialog.showModal();
        } else {
          dialog.setAttribute('open', '');
        }
      }
    } else if (dialog.open) {
      if (typeof dialog.close === 'function') {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
    }
  }, [showWelcomeDialog]);

  // Safari fallback for light-dismiss (`closedby="any"`).
  useEffect(() => {
    const dialog = welcomeDialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    let pressedOutside = false;
    const isOutside = (event: PointerEvent) => {
      const rect = dialog.getBoundingClientRect();
      return (
        event.clientX < rect.left
        || event.clientX > rect.right
        || event.clientY < rect.top
        || event.clientY > rect.bottom
      );
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (!dialog.open) return;
      pressedOutside = isOutside(event);
    };

    const handlePointerUp = (event: PointerEvent) => {
      if (!dialog.open) return;
      if (pressedOutside && isOutside(event)) {
        writeBrowserStorage('local', welcomeStorageKey, '1');
        setWelcomeDismissed(true);
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, [welcomeStorageKey]);

  const dismissWelcomeDialog = () => {
    writeBrowserStorage('local', welcomeStorageKey, '1');
    setWelcomeDismissed(true);
  };

  const handleEnable = async () => {
    if (!status?.vapidPublicKey) return;
    writeBrowserStorage('local', welcomeStorageKey, '1');
    writeBrowserStorage('local', optedOutStorageKey, '');
    setWelcomeDismissed(true);
    mutatingRef.current = true;
    requestVersion.current += 1;
    setBusy(true);
    setError('');
    setTestNotice('');

    try {
      const permission = await Notification.requestPermission();
      setPermissionState(permission);
      if (permission !== 'granted') {
        if (permission === 'default') {
          setError(t.permissionDismissed);
        }
        return;
      }

      const subscription = await subscribeBrowserPush(status.vapidPublicKey);
      const nextStatus = await requestPushPreference(student, 'subscribe', {
        subscription,
        language,
      });
      cacheStatus(student.id, nextStatus);
      setStatus(nextStatus);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t.failed);
    } finally {
      mutatingRef.current = false;
      setBusy(false);
    }
  };

  const handleDisable = async () => {
    writeBrowserStorage('local', optedOutStorageKey, '1');
    mutatingRef.current = true;
    requestVersion.current += 1;
    setBusy(true);
    setError('');
    setTestNotice('');

    try {
      const existing = await getExistingPushSubscription();
      if (!existing) {
        setStatus(await requestPushPreference(student, 'status'));
        return;
      }
      const nextStatus = await requestPushPreference(student, 'unsubscribe', { endpoint: existing.endpoint });
      cacheStatus(student.id, nextStatus);
      setStatus(nextStatus);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t.failed);
    } finally {
      mutatingRef.current = false;
      setBusy(false);
    }
  };

  const handleSendTest = async () => {
    setTesting(true);
    setError('');
    setTestNotice('');

    try {
      const existing = await getExistingPushSubscription();
      if (!existing) {
        setError(t.failed);
        return;
      }
      const result = await requestPushPreference<{ ok: boolean; sent: number }>(student, 'test', {
        endpoint: existing.endpoint,
        language,
      });
      if (result.ok) {
        setTestNotice(t.testSent);
      } else {
        setError(t.failed);
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t.failed);
    } finally {
      setTesting(false);
    }
  };

  const handleRetryPermissionCheck = () => {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      setPermissionState(Notification.permission);
    }
    setError('');
  };

  if (status && !status.configured) {
    return null;
  }

  return (
    <section className="push-card" aria-labelledby="push-card-title">
      <div className="push-card-heading">
        <div className="push-card-icon" aria-hidden="true">
          <BellRing size={21} />
        </div>
        <div className="push-card-title-group">
          <div className="push-card-title-line">
            <h3 id="push-card-title">{t.title}</h3>
            <span className="push-card-badge">{t.badge}</span>
          </div>
          <p>{t.description}</p>
        </div>
      </div>

      {loading && !status ? (
        <div className="push-card-loading" role="status">{t.loading}</div>
      ) : platform.isInAppBrowser ? (
        <div className="push-card-callout">
          <div className="push-card-callout-copy">
            <strong>{t.inAppTitle}</strong>
            <span>{t.inAppBody}</span>
          </div>
          <button type="button" className="push-card-secondary-btn" onClick={onOpenInstallGuide}>
            <Smartphone size={16} aria-hidden="true" />
            {t.openInstallGuide}
          </button>
        </div>
      ) : platform.isIos && !standalone ? (
        <div className="push-card-callout">
          <div className="push-card-callout-copy">
            <strong>{t.iosInstallTitle}</strong>
            <span>{t.iosInstallBody}</span>
          </div>
          <button type="button" className="push-card-secondary-btn" onClick={onOpenInstallGuide}>
            <Smartphone size={16} aria-hidden="true" />
            {t.openInstallGuide}
          </button>
        </div>
      ) : !pushSupported ? (
        <p className="push-card-muted-note">{t.unsupported}</p>
      ) : permissionState === 'denied' ? (
        <div className="push-card-callout push-card-callout--warn">
          <div className="push-card-callout-copy">
            <strong>{t.deniedTitle}</strong>
            <span>{t.deniedBody}</span>
          </div>
          <button type="button" className="push-card-secondary-btn" onClick={handleRetryPermissionCheck}>
            <BellOff size={16} aria-hidden="true" />
            {t.retry}
          </button>
        </div>
      ) : status?.deviceSubscribed ? (
        <div className="push-card-active">
          <div className="push-card-active-info">
            <span className="push-card-active-icon" aria-hidden="true">
              <CheckCircle2 size={18} />
            </span>
            <div>
              <strong>{t.active}</strong>
              <span>{testNotice || t.activeDetail}</span>
            </div>
          </div>
          <div className="push-card-active-actions">
            <button
              type="button"
              className="push-card-test-btn"
              onClick={handleSendTest}
              disabled={busy || testing}
            >
              <Send size={14} aria-hidden="true" />
              {testing ? t.sendingTest : t.sendTest}
            </button>
            <button
              type="button"
              className="push-card-off-btn"
              onClick={handleDisable}
              disabled={busy || testing}
            >
              {t.turnOff}
            </button>
          </div>
        </div>
      ) : !status && error ? null : (
        <div className="push-card-actions">
          <button
            type="button"
            className="push-card-enable-btn"
            onClick={handleEnable}
            disabled={busy || !status?.vapidPublicKey}
          >
            <Bell size={16} aria-hidden="true" />
            {busy ? t.enabling : t.enable}
          </button>
        </div>
      )}

      {error && <p className="push-card-error" role="alert">{error}</p>}

      <dialog
        ref={welcomeDialogRef}
        className="push-welcome-dialog"
        aria-labelledby={welcomeTitleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={dismissWelcomeDialog}
        onCancel={(event) => {
          event.preventDefault();
          dismissWelcomeDialog();
        }}
      >
        <div className="push-welcome-dialog__top">
          <span className="push-welcome-dialog__icon" aria-hidden="true">
            <BellRing size={22} />
          </span>
          <button
            type="button"
            className="push-welcome-dialog__close"
            onClick={dismissWelcomeDialog}
            aria-label={t.welcomeClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <h1 id={welcomeTitleId} className="push-welcome-dialog__title">{t.welcomeTitle}</h1>
        <p className="push-welcome-dialog__body">{t.welcomeBody}</p>

        <div className="push-welcome-dialog__actions">
          <button
            type="button"
            className="push-welcome-dialog__enable"
            autoFocus
            onClick={() => void handleEnable()}
            disabled={busy}
          >
            <Bell size={16} aria-hidden="true" />
            {busy ? t.enabling : t.welcomeEnable}
          </button>
          <button
            type="button"
            className="push-welcome-dialog__later"
            onClick={dismissWelcomeDialog}
          >
            {t.welcomeLater}
          </button>
        </div>
      </dialog>
    </section>
  );
}
