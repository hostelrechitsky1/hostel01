export const urlBase64ToUint8Array = (base64String: string): Uint8Array<ArrayBuffer> => {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);

  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }

  return outputArray;
};

export const isWebPushSupported = (): boolean => (
  typeof window !== 'undefined'
  && 'serviceWorker' in navigator
  && 'PushManager' in window
  && 'Notification' in window
);

const getActiveSwRegistration = async (): Promise<ServiceWorkerRegistration | null> => {
  if (!isWebPushSupported()) return null;

  const scopedRegistration = await navigator.serviceWorker.getRegistration('/sw.js');
  if (scopedRegistration) return scopedRegistration;

  const fallbackRegistration = await navigator.serviceWorker.getRegistration();
  return fallbackRegistration ?? null;
};

export const getExistingPushSubscription = async (): Promise<PushSubscription | null> => {
  try {
    const registration = await getActiveSwRegistration();
    if (!registration?.pushManager) return null;
    return await registration.pushManager.getSubscription();
  } catch {
    return null;
  }
};

export const subscribeBrowserPush = async (vapidPublicKey: string): Promise<PushSubscriptionJSON> => {
  if (!isWebPushSupported()) {
    throw new Error('Web Push is not supported in this browser.');
  }

  let registration = await getActiveSwRegistration();
  if (!registration) {
    registration = await navigator.serviceWorker.register('/sw.js');
  }

  const activeRegistration = registration.active ? registration : await waitForServiceWorker();
  const existing = await activeRegistration.pushManager.getSubscription();
  const applicationServerKey = urlBase64ToUint8Array(vapidPublicKey);
  if (existing) {
    const previousKey = existing.options.applicationServerKey;
    if (previousKey && new Uint8Array(previousKey).every((byte, index) => byte === applicationServerKey[index])
      && previousKey.byteLength === applicationServerKey.byteLength) {
      return existing.toJSON();
    }
    await existing.unsubscribe();
  }

  const subscription = await activeRegistration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey,
  });

  return subscription.toJSON();
};

const waitForServiceWorker = () => new Promise<ServiceWorkerRegistration>((resolve, reject) => {
  const timer = window.setTimeout(() => reject(new Error('Reload HostelOne and try enabling alerts again.')), 8000);
  void navigator.serviceWorker.ready.then(resolve, reject).finally(() => window.clearTimeout(timer));
});
