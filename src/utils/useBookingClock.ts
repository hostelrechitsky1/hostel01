import { useEffect, useState } from 'react';

export const useBookingClock = () => {
    const [now, setNow] = useState(() => new Date());

    useEffect(() => {
        let minuteTimer: number;
        const refreshClock = () => setNow(new Date());
        // Slot boundaries and Saturday's release are exact minutes, independent
        // of the seconds at which the resident opened the page.
        const scheduleMinute = () => {
            window.clearTimeout(minuteTimer);
            if (document.hidden) return;
            minuteTimer = window.setTimeout(() => {
                refreshClock();
                scheduleMinute();
            }, 60_000 - Date.now() % 60_000);
        };
        const refreshWhenVisible = () => {
            if (!document.hidden) refreshClock();
            scheduleMinute();
        };
        scheduleMinute();
        document.addEventListener('visibilitychange', refreshWhenVisible);
        window.addEventListener('focus', refreshWhenVisible);

        return () => {
            window.clearTimeout(minuteTimer);
            document.removeEventListener('visibilitychange', refreshWhenVisible);
            window.removeEventListener('focus', refreshWhenVisible);
        };
    }, []);

    return now;
};
