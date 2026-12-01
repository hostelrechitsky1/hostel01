import { useEffect, useState } from 'react';
import { getNextAutoOpenDate } from './time';

export const useBookingClock = () => {
    const [now, setNow] = useState(() => new Date());

    useEffect(() => {
        let openingTimer: number;
        const refreshClock = () => setNow(new Date());
        const scheduleOpening = () => {
            const current = new Date();
            const opening = getNextAutoOpenDate(current);
            const delay = opening.getTime() - current.getTime();
            if (delay <= 0) return;
            openingTimer = window.setTimeout(() => {
                refreshClock();
                scheduleOpening();
            }, delay);
        };
        const refreshWhenVisible = () => {
            if (document.visibilityState === 'visible') refreshClock();
        };

        scheduleOpening();
        const minuteTimer = window.setInterval(refreshWhenVisible, 60_000);
        document.addEventListener('visibilitychange', refreshWhenVisible);
        window.addEventListener('focus', refreshClock);

        return () => {
            window.clearTimeout(openingTimer);
            window.clearInterval(minuteTimer);
            document.removeEventListener('visibilitychange', refreshWhenVisible);
            window.removeEventListener('focus', refreshClock);
        };
    }, []);

    return now;
};
