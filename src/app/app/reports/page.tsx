import { redirect } from "next/navigation";

/** Reports moved under Administration; keep old links and bookmarks working. */
export default async function MovedToAdmin({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  const query = new URLSearchParams(await searchParams).toString();
  redirect(`/app/admin/reports${query ? `?${query}` : ""}`);
}
