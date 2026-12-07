"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Scale } from "lucide-react";
import { AccountingStatements } from "@/components/finance/accounting-statements";
import { AccountingExport } from "@/components/finance/accounting-export";
import { Button } from "@/components/ui/button";
import { useBranch } from "@/lib/branch-context";

export default function AccountingStatementsPage() {
  const { selectedBranchId } = useBranch();
  const [effectiveBranchId, setEffectiveBranchId] = useState<string | null>(selectedBranchId ?? null);

  useEffect(() => {
    setEffectiveBranchId(selectedBranchId ?? null);
  }, [selectedBranchId]);

  return (
    <div className="container mx-auto space-y-6 py-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight">
            <Scale className="h-6 w-6 text-primary" />
            Balanza y Estados Contables
          </h1>
          <p className="text-sm text-muted-foreground">
            Balanza de comprobación, estado de resultados, balance general, flujo realizado, puente P&L y auxiliar de mayor con trazabilidad a pólizas publicadas.
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <Link href="/dashboard/finance/results">
            <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
            Resultados operativos
          </Link>
        </Button>
      </div>

      <AccountingExport branchId={effectiveBranchId} />
      <AccountingStatements
        branchId={effectiveBranchId}
        onBranchChange={setEffectiveBranchId}
      />
    </div>
  );
}
