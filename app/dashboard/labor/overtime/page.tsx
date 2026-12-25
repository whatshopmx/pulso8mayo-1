"use client";

import { OvertimeDashboard } from "@/components/labor/overtime-dashboard"
import { useRequireRole } from "@/hooks/use-session"
import { useBranch } from "@/lib/branch-context"

export default function OvertimeReportsPage() {
    const { session, loading } = useRequireRole(['SUPER_ADMIN', 'OWNER', 'ADMIN', 'GERENTE', 'SUPERVISOR']);
    const { selectedBranchId } = useBranch();

    if (loading) {
        return null;
    }

    return (
        <div className="space-y-6">
            <OvertimeDashboard 
                branchId={selectedBranchId || session?.user?.branchId || undefined}
                userRole={session?.user?.role || undefined}
            />
        </div>
    )
}
