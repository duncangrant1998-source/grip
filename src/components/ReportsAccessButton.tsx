import { ActionForm } from "@/components/ActionForm";
import { btnGhost } from "@/components/ui";
import { setReportsAccess } from "@/app/app/admin/actions";

/** The shop owner's switch for letting one person see Reports. */
export function ReportsAccessButton({
  employeeId,
  userId,
  allowed,
}: {
  employeeId: string;
  userId: string;
  allowed: boolean;
}) {
  return (
    <ActionForm action={setReportsAccess} className="inline-block" keepAfterSuccess>
      <input type="hidden" name="employee_id" value={employeeId} />
      <input type="hidden" name="user_id" value={userId} />
      <input type="hidden" name="allowed" value={allowed ? "" : "on"} />
      <button className={btnGhost}>{allowed ? "Remove Access" : "Allow Access"}</button>
    </ActionForm>
  );
}
