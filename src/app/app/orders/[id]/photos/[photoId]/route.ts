import { requireSession, inShop } from "@/lib/auth";
import { canSeeOrder } from "@/lib/queries";

export const dynamic = "force-dynamic";

/**
 * Serves one vehicle check-in photo's raw bytes. Gated the same way the page
 * itself is (tenant isolation via RLS, plus the technician's narrower
 * own-jobs-only scope through canSeeOrder) rather than being a bare file URL
 * anyone with the id could fetch.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string; photoId: string }> },
) {
  const session = await requireSession();
  const { id, photoId } = await params;

  if (!(await canSeeOrder(session, id))) {
    return new Response("Not found", { status: 404 });
  }

  const [photo] = await inShop(session, (tx) => tx<
    { mime_type: string; content: Buffer }[]
  >`
    SELECT mime_type, content FROM grip.work_order_checkin_photos
    WHERE id = ${photoId} AND work_order_id = ${id}`);

  if (!photo) return new Response("Not found", { status: 404 });

  return new Response(new Uint8Array(photo.content), {
    headers: {
      "content-type": photo.mime_type,
      // Private: these can be evidence in a dispute, not something to cache publicly.
      "cache-control": "private, max-age=3600",
    },
  });
}
