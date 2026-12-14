"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import { THEME_COOKIE } from "@/lib/theme";

export async function setTheme(formData: FormData) {
  await requireSession();
  const theme = formData.get("theme") === "dark" ? "dark" : "light";

  // A cookie rather than a database column: the choice follows the screen (a
  // bright office PC and a phone can differ) and is read before the page draws,
  // so there is no white flash.
  (await cookies()).set(THEME_COOKIE, theme, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
  });
  revalidatePath("/", "layout");
}
