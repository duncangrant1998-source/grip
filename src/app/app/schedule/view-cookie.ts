/**
 * Each login's last calendar view (day, week or month), kept in this browser.
 * Keyed by user so people sharing a shop computer each keep their own.
 */
export const calendarViewCookie = (userId: string) => `grip_calendar_view_${userId}`;
