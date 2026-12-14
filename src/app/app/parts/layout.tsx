import { SectionShell } from "@/components/SectionShell";
import { requireSession } from "@/lib/auth";
import { hasRole } from "@/lib/permissions";
import { PartsNav } from "./PartsNav";

export default async function PartsLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  return (
    <SectionShell nav={<PartsNav showReports={hasRole(session.role, "parts_advisor", session.extraRoles)} />}>
      {children}
    </SectionShell>
  );
}
