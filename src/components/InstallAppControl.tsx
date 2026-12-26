import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, MoreVertical, PlusSquare, Share, Smartphone, X } from 'lucide-react';
import { readBrowserStorage, writeBrowserStorage } from '../utils/browserStorage';
import {
  detectInstallPlatform,
  getPwaInstallState,
  initPwaInstallCapture,
  promptNativeInstall,
  subscribePwaInstallState,
} from '../utils/pwaInstall';
import type { ResidentPortalLanguage } from '../utils/residentPortalLanguage';
import './InstallAppControl.css';

const INSTALL_HINT_STORAGE_KEY = 'hostel_install_hint_seen_v1';

interface InstallAppControlProps {
  language: ResidentPortalLanguage;
  variant: 'header' | 'login';
  showFirstTimeHint?: boolean;
  openGuideSignal?: number;
}

const getCopy = (language: ResidentPortalLanguage) => {
  const isRussian = language === 'ru';
  return isRussian
    ? {
        buttonLabel: 'Установить приложение HostelOne',
        loginButtonText: 'Установить',
        hintTitle: 'Установите HostelOne',
        hintBody: 'Нажмите на значок загрузки, чтобы добавить HostelOne на главный экран для быстрого доступа и уведомлений о стирке.',
        hintButton: 'Понятно',
        hintClose: 'Закрыть подсказку',
        modalTitle: 'Добавить HostelOne на экран',
        modalSubtitle: 'Откройте быстрый доступ и мгновенные push-уведомления о стирке.',
        closeModal: 'Закрыть',
        inAppWarningTitle: 'Откройте в Safari или Chrome',
        inAppWarningBody: 'Вы открыли сайт внутри приложения (Telegram, WhatsApp и др.). Здесь установка и уведомления не работают.',
        inAppStep1: 'Нажмите меню (⋯ или ⋮) и выберите «Открыть в Safari» или «Открыть в браузере».',
        copyLink: 'Скопировать ссылку',
        copiedLink: 'Ссылка скопирована',
        iosTitle: 'Установка на iPhone / iPad',
        iosNonSafariNote: 'Для push-уведомлений на iPhone откройте эту ссылку именно в Safari.',
        iosStep1: 'Нажмите кнопку «Поделиться» на нижней панели Safari.',
        iosStep2: 'Прокрутите вниз и выберите «На экран „Домой“».',
        iosStep3: 'Нажмите «Добавить», затем откройте HostelOne с главного экрана, чтобы включить уведомления.',
        androidTitle: 'Установка на телефон или компьютер',
        androidStep1: 'Нажмите кнопку меню браузера (⋮) в правом верхнем углу.',
        androidStep2: 'Выберите «Установить приложение» или «Добавить на гл. экран» и подтвердите установку.',
        doneButton: 'Готово',
      }
    : {
        buttonLabel: 'Install HostelOne app',
        loginButtonText: 'Install',
        hintTitle: 'Install HostelOne',
        hintBody: 'Now you can tap the download icon to add HostelOne to your home screen for quick access and laundry alerts.',
        hintButton: 'Got it',
        hintClose: 'Dismiss install hint',
        modalTitle: 'Add HostelOne to Home Screen',
        modalSubtitle: 'Get one-tap access and instant push alerts for your laundry slots.',
        closeModal: 'Close',
        inAppWarningTitle: 'Open in Safari or Chrome first',
        inAppWarningBody: 'You are viewing this inside an in-app browser (such as Telegram or WhatsApp), which blocks installation and notifications.',
        inAppStep1: 'Tap the menu (⋯ or ⋮) and choose “Open in Safari” or “Open in Chrome”.',
        copyLink: 'Copy link',
        copiedLink: 'Link copied',
        iosTitle: 'How to install on iPhone / iPad',
        iosNonSafariNote: 'For push notifications on iPhone, please open this link in Safari first.',
        iosStep1: 'Tap the Share button at the bottom of Safari.',
        iosStep2: 'Scroll down and tap “Add to Home Screen”.',
        iosStep3: 'Tap “Add”, then open HostelOne from your Home Screen to enable push alerts.',
        androidTitle: 'How to install on Android or Desktop',
        androidStep1: 'Tap the browser menu icon (⋮) in the top corner.',
        androidStep2: 'Select “Install app” or “Add to Home screen”, then confirm Install.',
        doneButton: 'Got it',
      };
};

export default function InstallAppControl({
  language,
  variant,
  showFirstTimeHint = false,
  openGuideSignal = 0,
}: InstallAppControlProps) {
  const [installState, setInstallState] = useState(() => {
    initPwaInstallCapture();
    return getPwaInstallState();
  });
  const [showHint, setShowHint] = useState(false);
  const [localGuideOpen, setLocalGuideOpen] = useState(false);
  const [dismissedSignal, setDismissedSignal] = useState(0);
  const [copied, setCopied] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  const platform = useMemo(() => detectInstallPlatform(), []);
  const copy = useMemo(() => getCopy(language), [language]);
  const guideOpen = localGuideOpen || (openGuideSignal > 0 && openGuideSignal > dismissedSignal);
  const isHintVisible = showHint && showFirstTimeHint && !installState.isInstalled;

  useEffect(() => {
    initPwaInstallCapture();
    return subscribePwaInstallState(setInstallState);
  }, []);

  useEffect(() => {
    if (!showFirstTimeHint || installState.isInstalled) {
      return;
    }

    if (readBrowserStorage('local', INSTALL_HINT_STORAGE_KEY) === '1') {
      return;
    }

    const timer = window.setTimeout(() => {
      if (document.querySelector('.laundry-hours-notice[open], dialog[open]')) {
        return;
      }
      setShowHint(true);
    }, 650);

    return () => window.clearTimeout(timer);
  }, [installState.isInstalled, showFirstTimeHint]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (guideOpen) {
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
  }, [guideOpen]);

  const closeGuide = () => {
    setLocalGuideOpen(false);
    setDismissedSignal(openGuideSignal);
  };

  // Safari fallback for light-dismiss (`closedby="any"`).
  useEffect(() => {
    const dialog = dialogRef.current;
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
        setLocalGuideOpen(false);
        setDismissedSignal((current) => Math.max(current, openGuideSignal));
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', handlePointerDown);
    dialog.addEventListener('pointerup', handlePointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', handlePointerDown);
      dialog.removeEventListener('pointerup', handlePointerUp);
    };
  }, [openGuideSignal]);

  const dismissFirstTimeHint = () => {
    writeBrowserStorage('local', INSTALL_HINT_STORAGE_KEY, '1');
    setShowHint(false);
  };

  const handleInstallClick = async () => {
    dismissFirstTimeHint();
    if (installState.canPrompt) {
      const outcome = await promptNativeInstall();
      if (outcome !== 'unavailable') {
        return;
      }
    }
    setCopied(false);
    setLocalGuideOpen(true);
  };

  const handleCopyLink = async () => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  if (installState.isInstalled && !guideOpen) {
    return null;
  }

  return (
    <div className={`install-app-control install-app-control--${variant}`}>
      {!installState.isInstalled && (
        <button
          type="button"
          onClick={handleInstallClick}
          className={variant === 'header' ? 'resident-header-install' : 'glass-button install-app-login-btn'}
          aria-label={copy.buttonLabel}
          title={copy.buttonLabel}
        >
          <Download size={variant === 'header' ? 18 : 16} aria-hidden="true" />
          {variant === 'login' && <span>{copy.loginButtonText}</span>}
        </button>
      )}

      {isHintVisible && (
        <div
          className="install-hint-callout"
          role="region"
          aria-label={copy.hintTitle}
        >
          <span className="install-hint-callout__arrow" aria-hidden="true" />
          <div className="install-hint-callout__top">
            <strong>{copy.hintTitle}</strong>
            <button
              type="button"
              className="install-hint-callout__close"
              onClick={dismissFirstTimeHint}
              aria-label={copy.hintClose}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </div>
          <p>{copy.hintBody}</p>
          <button
            type="button"
            className="install-hint-callout__ack"
            onClick={dismissFirstTimeHint}
          >
            {copy.hintButton}
          </button>
        </div>
      )}

      <dialog
        ref={dialogRef}
        className="install-guide-dialog"
        aria-labelledby={titleId}
        {...({ closedby: 'any' } as Record<string, string>)}
        onClose={closeGuide}
        onCancel={(event) => {
          event.preventDefault();
          closeGuide();
        }}
      >
        <div className="install-guide-dialog__header">
          <div className="install-guide-dialog__app">
            <img
              src="/icons/icon-192.png?v=2"
              alt="HostelOne"
              width={48}
              height={48}
              className="install-guide-dialog__icon"
            />
            <div>
              <h1 id={titleId} className="install-guide-dialog__title">{copy.modalTitle}</h1>
              <p className="install-guide-dialog__subtitle">{copy.modalSubtitle}</p>
            </div>
          </div>
          <button
            type="button"
            className="install-guide-dialog__close"
            onClick={closeGuide}
            aria-label={copy.closeModal}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="install-guide-dialog__body">
          {platform.isInAppBrowser && (
            <div className="install-guide-alert">
              <div className="install-guide-alert__title">{copy.inAppWarningTitle}</div>
              <p>{copy.inAppWarningBody}</p>
              <p className="install-guide-alert__step">{copy.inAppStep1}</p>
              <button type="button" className="install-guide-copy" onClick={handleCopyLink}>
                {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
                <span>{copied ? copy.copiedLink : copy.copyLink}</span>
              </button>
            </div>
          )}

          {platform.isIos ? (
            <div className="install-guide-steps">
              <h2>{copy.iosTitle}</h2>
              {!platform.isIosSafari && !platform.isInAppBrowser && (
                <p className="install-guide-note">{copy.iosNonSafariNote}</p>
              )}
              <ol>
                <li>
                  <span className="install-guide-step-icon" aria-hidden="true">
                    <Share size={17} />
                  </span>
                  <span>{copy.iosStep1}</span>
                </li>
                <li>
                  <span className="install-guide-step-icon" aria-hidden="true">
                    <PlusSquare size={17} />
                  </span>
                  <span>{copy.iosStep2}</span>
                </li>
                <li>
                  <span className="install-guide-step-icon" aria-hidden="true">
                    <Smartphone size={17} />
                  </span>
                  <span>{copy.iosStep3}</span>
                </li>
              </ol>
            </div>
          ) : (
            <div className="install-guide-steps">
              <h2>{copy.androidTitle}</h2>
              <ol>
                <li>
                  <span className="install-guide-step-icon" aria-hidden="true">
                    <MoreVertical size={17} />
                  </span>
                  <span>{copy.androidStep1}</span>
                </li>
                <li>
                  <span className="install-guide-step-icon" aria-hidden="true">
                    <Download size={17} />
                  </span>
                  <span>{copy.androidStep2}</span>
                </li>
              </ol>
            </div>
          )}
        </div>

        <div className="install-guide-dialog__footer">
          <button
            type="button"
            className="primary-button install-guide-dialog__done"
            autoFocus
            onClick={closeGuide}
          >
            {copy.doneButton}
          </button>
        </div>
      </dialog>
    </div>
  );
}
