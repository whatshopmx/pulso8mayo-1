"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { AccountingJournals } from "@/components/finance/accounting-journals";
import { useBranch } from "@/lib/branch-context";

function AccountingJournalsInner() {
  const { selectedBranchId, branches } = useBranch();
  const searchParams = useSearchParams();
  const initialJournalId = searchParams.get("journalId");
  return (
    <AccountingJournals
      key={selectedBranchId ?? "ALL"}
      branchId={selectedBranchId}
      branches={branches}
      initialJournalId={initialJournalId}
    />
  );
}

export default function AccountingJournalsPage() {
  return (
    <Suspense fallback={<div className="container mx-auto max-w-6xl px-4 py-6 text-sm text-muted-foreground">Cargando pólizas…</div>}>
      <AccountingJournalsInner />
    </Suspense>
  );
}
