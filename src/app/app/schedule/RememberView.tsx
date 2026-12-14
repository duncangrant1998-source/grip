"use client";

import { useEffect } from "react";
import type { CalendarViewName } from "./CalendarBoard";
import { calendarViewCookie } from "./view-cookie";

/**
 * Saves the view on screen. Done in the browser rather than on request, because
 * prefetching the Day / Week / Month links would otherwise save a view nobody
 * opened.
 */
export function RememberView({ userId, view }: { userId: string; view: CalendarViewName }) {
  useEffect(() => {
    document.cookie = `${calendarViewCookie(userId)}=${view}; path=/app; max-age=31536000; samesite=lax`;
  }, [userId, view]);
  return null;
}
