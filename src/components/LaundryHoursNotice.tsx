import { useEffect, useRef, useState } from 'react';
import { readBrowserStorage, writeBrowserStorage } from '../utils/browserStorage';
import { SLOT_DAY_START_TIME } from '../types';
import { SLOT_DAY_END_LABEL, SLOT_MAINTENANCE_START_TIME } from '../utils/slotSchedule';
import './LaundryHoursNotice.css';

interface LaundryHoursNoticeProps {
    residentId: string;
    isRussian: boolean;
}

export default function LaundryHoursNotice({ residentId, isRussian }: LaundryHoursNoticeProps) {
    const storageKey = `hostel_laundry_hours_notice_2026_12_02:${residentId}`;
    const [dismissed, setDismissed] = useState(() => readBrowserStorage('local', storageKey) === '1');
    const dialogRef = useRef<HTMLDialogElement>(null);
    const headingRef = useRef<HTMLHeadingElement>(null);

    useEffect(() => {
        if (dismissed) return;
        const dialog = dialogRef.current;
        if (dialog && !dialog.open) {
            dialog.showModal();
            headingRef.current?.focus();
        }

        const onStorage = (event: StorageEvent) => {
            if (event.key === storageKey && event.newValue === '1') {
                dialog?.close();
                setDismissed(true);
            }
        };
        window.addEventListener('storage', onStorage);
        return () => {
            window.removeEventListener('storage', onStorage);
            dialog?.close();
        };
    }, [dismissed, storageKey]);

    if (dismissed) return null;

    const dismiss = () => {
        writeBrowserStorage('local', storageKey, '1');
        dialogRef.current?.close();
        setDismissed(true);
    };

    const copy = isRussian ? {
        title: 'Новые часы работы прачечной',
        timezone: 'Время указано по Минску.',
        wednesdays: 'По средам',
        otherDays: 'В остальные дни',
        availability: 'Сейчас доступна только машина № 3',
        reminderStart: 'Пожалуйста, пользуйтесь машиной только в течение ',
        reminderDuration: 'забронированного часа',
        reminderEnd: ' и забирайте вещи вовремя, чтобы следующий студент мог начать стирку.',
        thanks: 'Спасибо, что помогаете всем успеть постирать!',
        dismiss: 'Понятно',
    } : {
        title: 'Laundry hours update',
        timezone: 'All times are Minsk time.',
        wednesdays: 'Wednesdays',
        otherDays: 'All other days',
        availability: 'Only Machine 3 is available right now',
        reminderStart: 'Please stick to your ',
        reminderDuration: 'one-hour booking',
        reminderEnd: ' and collect your clothes by the end so the next student can start on time.',
        thanks: 'Thanks for helping everyone get a turn!',
        dismiss: 'Got it',
    };

    return (
        <dialog
            className="laundry-hours-notice"
            ref={dialogRef}
            aria-labelledby="laundry-hours-notice-title"
            aria-describedby="laundry-hours-notice-timezone"
            onCancel={(event) => {
                event.preventDefault();
                dismiss();
            }}
        >
            <div className="laundry-hours-notice__content">
                <span className="laundry-hours-notice__icon" aria-hidden="true" />
                <h2 ref={headingRef} id="laundry-hours-notice-title" tabIndex={-1}>{copy.title}</h2>
                <p id="laundry-hours-notice-timezone" className="laundry-hours-notice__intro">{copy.timezone}</p>

                <dl className="laundry-hours-notice__hours">
                    <div><dt>{copy.wednesdays}</dt><dd>{SLOT_MAINTENANCE_START_TIME}–{SLOT_DAY_END_LABEL}</dd></div>
                    <div><dt>{copy.otherDays}</dt><dd>{SLOT_DAY_START_TIME}–{SLOT_DAY_END_LABEL}</dd></div>
                </dl>

                <div className="laundry-hours-notice__availability">
                    <strong>{copy.availability}</strong>
                    <p>{copy.reminderStart}<b>{copy.reminderDuration}</b>{copy.reminderEnd}</p>
                </div>
                <p className="laundry-hours-notice__thanks">{copy.thanks}</p>
            </div>

            <button type="button" className="laundry-hours-notice__dismiss" onClick={dismiss}>{copy.dismiss}</button>
        </dialog>
    );
}
