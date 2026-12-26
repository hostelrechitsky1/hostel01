import { useEffect, useState, useSyncExternalStore } from 'react';
import type { AppSettings, Booking, Machine } from '../types';

const subscribeToVisibility = (onChange: () => void) => {
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
};
const isVisible = () => !document.hidden;

// Keep the small live data sets separate from bootstrap. A delayed or cached
// bootstrap response should never replace a newer server-confirmed status.
export const useDashboardStatus = (enabled: boolean, date: string, reloadKey: number) => {
    const visible = useSyncExternalStore(subscribeToVisibility, isVisible, () => false);
    const [machines, setMachines] = useState<Machine[]>();
    const [settings, setSettings] = useState<AppSettings>();
    const [day, setDay] = useState<{ date: string; bookings: Booking[] }>();

    useEffect(() => {
        if (!enabled || !visible) return;
        let active = true;
        const subscriptions: Array<() => void> = [];

        void import('../services/residentLiveService').then(({ residentLiveService }) => {
            if (!active) return;
            subscriptions.push(residentLiveService.subscribeToMachines(
                next => { if (active) setMachines(next); },
                () => { if (active) setMachines(undefined); },
                { serverOnly: true }
            ));
            subscriptions.push(residentLiveService.subscribeToSettings(
                next => { if (active) setSettings(next); },
                () => { if (active) setSettings(undefined); }
            ));
            subscriptions.push(residentLiveService.subscribeToBookingsForDate(
                date,
                bookings => { if (active) setDay({ date, bookings }); },
                () => { if (active) setDay(undefined); },
                { serverOnly: true }
            ));
        }).catch(error => console.warn('Live dashboard status unavailable', error));

        return () => {
            active = false;
            subscriptions.forEach(unsubscribe => unsubscribe());
        };
    }, [date, enabled, reloadKey, visible]);

    return { machines, settings, today: day?.date === date ? day.bookings : undefined };
};
