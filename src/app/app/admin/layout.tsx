import { SectionShell } from "@/components/SectionShell";
import { requireSession } from "@/lib/auth";
import { canAccessDepartment } from "@/lib/permissions";
import { AdminNav } from "./AdminNav";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  const isAdmin = canAccessDepartment(session.role, "admin", session.extraRoles);

  // Each page checks its own access; this only decides what the menu lists.
  return (
    <SectionShell nav={<AdminNav isAdmin={isAdmin} showReports={session.canViewReports} />}>
      {children}
    </SectionShell>
  );
}
