import { readBrowserStorage, writeBrowserStorage } from './browserStorage';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

export interface InstallPlatform {
  isIos: boolean;
  isAndroid: boolean;
  isInAppBrowser: boolean;
  isIosSafari: boolean;
}

export interface PwaInstallState {
  canPrompt: boolean;
  isInstalled: boolean;
}

type PwaInstallListener = (state: PwaInstallState) => void;

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installedByEvent = false;
let captureInitialized = false;
const listeners = new Set<PwaInstallListener>();

export const isStandaloneMode = (): boolean => {
  if (typeof window === 'undefined') return false;

  const matchesDisplayMode = typeof window.matchMedia === 'function'
    && window.matchMedia('(display-mode: standalone)').matches;
  const navigatorWithStandalone = window.navigator as Navigator & { standalone?: boolean };

  return Boolean(matchesDisplayMode || navigatorWithStandalone?.standalone === true);
};

export const detectInstallPlatform = (
  userAgent?: string,
  maxTouchPoints?: number,
): InstallPlatform => {
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const touchPoints = maxTouchPoints ?? (typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0);

  const isIos = /iPad|iPhone|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isInAppBrowser = /Telegram|WhatsApp|Instagram|FBAN|FBAV|Line\/|TikTok|Bytedance|Snapchat|VKAndroid|VKiOS|; wv\)/i.test(ua);
  const isIosSafari = isIos
    && !isInAppBrowser
    && /Safari/i.test(ua)
    && !/CriOS|FxiOS|EdgiOS|OPiOS|YaBrowser|GSA/i.test(ua);

  return { isIos, isAndroid, isInAppBrowser, isIosSafari };
};

export const getPwaInstallState = (): PwaInstallState => ({
  canPrompt: Boolean(deferredPrompt),
  isInstalled: installedByEvent || isStandaloneMode(),
});

const notifyListeners = () => {
  const snapshot = getPwaInstallState();
  listeners.forEach((listener) => listener(snapshot));
};

const handleBeforeInstallPrompt = (event: Event) => {
  event.preventDefault();
  deferredPrompt = event as BeforeInstallPromptEvent;
  notifyListeners();
};

const handleAppInstalled = () => {
  installedByEvent = true;
  deferredPrompt = null;
  notifyListeners();
};

export const initPwaInstallCapture = (): void => {
  if (typeof window === 'undefined' || captureInitialized) return;
  captureInitialized = true;
  window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
  window.addEventListener('appinstalled', handleAppInstalled);
};

export const subscribePwaInstallState = (listener: PwaInstallListener): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const promptNativeInstall = async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
  if (!deferredPrompt) return 'unavailable';

  const promptEvent = deferredPrompt;
  deferredPrompt = null;
  notifyListeners();

  try {
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    return outcome;
  } catch {
    return 'unavailable';
  }
};

export const reportResidentAppInstall = async (
  student: { id: string; roomNumber: string; pin?: string },
  source: 'standalone' | 'appinstalled',
): Promise<void> => {
  const storageKey = `hostel_app_install_reported_v1:${student.id}`;
  if (readBrowserStorage('local', storageKey) === '1') {
    return;
  }

  const { isIos, isAndroid } = detectInstallPlatform();
  const platform = isIos ? 'ios' : isAndroid ? 'android' : 'desktop';

  try {
    const response = await fetch('/.netlify/functions/resident-app-install', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studentId: student.id,
        roomNumber: student.roomNumber,
        pin: student.pin,
        platform,
        source,
      }),
    });
    if (response.ok) {
      writeBrowserStorage('local', storageKey, '1');
    }
  } catch {
    // Ignore transient network errors so reporting retries on next standalone visit.
  }
};

export const resetPwaInstallStateForTests = (): void => {
  if (typeof window !== 'undefined' && captureInitialized) {
    window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.removeEventListener('appinstalled', handleAppInstalled);
  }
  deferredPrompt = null;
  installedByEvent = false;
  captureInitialized = false;
  listeners.clear();
};
