import Link from "next/link";
import { ROLE_LABELS } from "@/lib/permissions";
import { dateTime } from "@/lib/format";
import { card } from "@/components/ui";
import type { ThreadRow } from "@/lib/messaging-queries";

/**
 * The conversation list, shared between the messages home screen (left
 * column) and an open thread (right-hand sidebar, see [id]/page.tsx) so the
 * two stay visually and behaviorally identical. `activeThreadId` highlights
 * whichever thread the caller is currently viewing.
 */
export function ThreadList({
  threads,
  currentUserId,
  activeThreadId,
  emptyMessage = "No conversations yet — start one with the form on the right.",
}: {
  threads: ThreadRow[];
  currentUserId: string;
  activeThreadId?: string;
  emptyMessage?: string;
}) {
  if (threads.length === 0) {
    return (
      <div className={`${card} overflow-hidden`}>
        <p className="px-5 py-10 text-center text-sm text-steel">{emptyMessage}</p>
      </div>
    );
  }

  return (
    <div className={`${card} overflow-hidden`}>
      <div className="divide-y divide-slate-100">
        {threads.map((t) => (
          <Link
            key={t.id}
            href={`/app/messages/${t.id}`}
            className={`block px-4 py-3 hover:bg-slate-50 ${t.id === activeThreadId ? "bg-slate-50" : ""}`}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className={`font-medium ${t.unread ? "" : "text-steel"}`}>{t.other_name}</span>
                  <span className="text-xs text-steel">{ROLE_LABELS[t.other_role]}</span>
                  {t.unread && <span className="h-2 w-2 shrink-0 rounded-full bg-red-600" aria-label="Unread" />}
                </div>
                {t.last_message_body && (
                  <p className={`truncate text-sm ${t.unread ? "font-medium" : "text-steel"}`}>
                    {t.last_message_sender_id === currentUserId ? "You: " : ""}
                    {t.last_message_body}
                  </p>
                )}
              </div>
              <span className="shrink-0 text-xs text-steel">{dateTime(t.last_message_at)}</span>
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
