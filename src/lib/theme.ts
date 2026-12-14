import "server-only";
import { cookies } from "next/headers";

export type Theme = "light" | "dark";

export const THEME_COOKIE = "grip_theme";

/** The look chosen on this device. Light unless someone picked dark. */
export async function getTheme(): Promise<Theme> {
  return (await cookies()).get(THEME_COOKIE)?.value === "dark" ? "dark" : "light";
}
