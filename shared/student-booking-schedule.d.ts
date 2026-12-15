export function getReleasedStudentBookingWeek(now?: Date): {
    start: string;
    end: string;
    weekId: string;
};
export function getStudentBookingReleaseTime(week: { end: string }): number;
