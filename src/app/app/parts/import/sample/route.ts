import { requireSession } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { partsCsvFile, SAMPLE_ROWS } from "@/lib/parts-csv";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await requireSession();
  if (!can(session.role, "inventory.edit", session.extraRoles)) {
    return new Response("Not allowed", { status: 403 });
  }
  return new Response(partsCsvFile(SAMPLE_ROWS), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": 'attachment; filename="grip-parts-sample.csv"',
    },
  });
}
