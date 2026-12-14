import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { calendarViewCookie } from "./view-cookie";

/**
 * A calendar address that names no view reopens the one this person last used.
 * The view goes into the address, so a screen left open doesn't change when the
 * same person picks another view in a second tab.
 */
export async function restoreCalendarView(
  userId: string, path: string, params: Record<string, string | undefined>,
) {
  if (params.view) return;
  const saved = (await cookies()).get(calendarViewCookie(userId))?.value;
  if (saved !== "week" && saved !== "month") return;
  const query = new URLSearchParams({ view: saved });
  for (const [k, v] of Object.entries(params)) if (v && k !== "view") query.set(k, v);
  redirect(`${path}?${query}`);
}
