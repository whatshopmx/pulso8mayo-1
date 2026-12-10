"use client";

/**
 * ShiftCell Component
 * Displays a single shift in the weekly matrix with accessible actions and LFT conflict details.
 */

import { memo } from "react";
import { cn } from "@/lib/utils";
import type { Shift, LFTViolation } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  MoreHorizontal,
  Edit,
  Trash2,
  Copy,
  AlertTriangle,
  Plus,
} from "lucide-react";

interface ShiftCellProps {
  shift?: Shift;
  isEmpty?: boolean;
  conflicts?: LFTViolation[];
  showBranchName?: boolean;
  compact?: boolean;
  onEdit?: (shift: Shift) => void;
  onDelete?: (shift: Shift) => void;
  onDuplicate?: (shift: Shift) => void;
  /** Celda vacía: crea un turno en ese día. */
  onAdd?: () => void;
  addLabel?: string;
  className?: string;
}

/** Se atenúa en reposo, pero aparece con hover, foco de teclado o puntero grueso. */
const REVEAL_ON_INTERACTION =
  "opacity-0 transition-opacity group-hover/cell:opacity-100 group-focus-within/cell:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100";

export const ShiftCell = memo(function ShiftCell({
  shift,
  isEmpty = false,
  conflicts,
  showBranchName = false,
  compact = false,
  onEdit,
  onDelete,
  onDuplicate,
  onAdd,
  addLabel,
  className,
}: ShiftCellProps) {
  if (isEmpty || !shift) {
    return (
      <button
        type="button"
        onClick={onAdd}
        aria-label={addLabel}
        className={cn(
          "min-h-11 w-full border border-dashed border-border rounded-md flex items-center justify-center px-2 py-2",
          compact ? "h-16" : "h-20",
          "text-muted-foreground text-xs sm:text-sm",
          "hover:border-foreground/40 hover:bg-muted/40 hover:text-foreground transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:border-ring",
          className
        )}
      >
        <Plus className="mr-1 h-4 w-4 shrink-0" aria-hidden />
        <span>Agregar turno</span>
      </button>
    );
  }

  const hasConflict = Boolean(conflicts && conflicts.length > 0);
  const hasErrorConflict = Boolean(
    conflicts && conflicts.some((c) => c.severity === "error")
  );

  const getStatusColor = (status: string) => {
    switch (status) {
      case "PUBLISHED":
        return "bg-success/10 border-success/25 text-success-text";
      case "DRAFT":
        return "bg-warning/10 border-warning/25 text-warning-text";
      case "CANCELLED":
        return "bg-muted border-border text-muted-foreground";
      default:
        return "bg-info/10 border-info/25 text-info";
    }
  };

  const getStatusLabel = (status: string) => {
    switch (status) {
      case "PUBLISHED":
        return "Publicado";
      case "DRAFT":
        return "Borrador";
      case "CANCELLED":
        return "Cancelado";
      default:
        return status;
    }
  };

  return (
    <div
      className={cn(
        "group/cell relative p-2 border rounded-md transition-colors",
        compact ? "min-h-16" : "min-h-20",
        "hover:border-foreground/30 focus-within:ring-2 focus-within:ring-ring",
        getStatusColor(shift.status),
        hasConflict &&
          (hasErrorConflict
            ? "ring-1 ring-destructive border-destructive/60"
            : "ring-1 ring-warning-text/60 border-warning/60"),
        className
      )}
    >
      <div className="flex h-full flex-col justify-between gap-1">
        <div className="flex items-start justify-between gap-1">
          <button
            type="button"
            onClick={() => onEdit?.(shift)}
            aria-label={`Editar turno de ${shift.userName} el ${shift.shiftDate}, ${shift.startTime} a ${shift.endTime}`}
            className="min-h-11 min-w-11 flex-1 text-left focus-visible:outline-none focus-visible:underline"
          >
            {!compact && (
              <span className="block font-medium text-sm truncate">
                {shift.userName}
              </span>
            )}
            <span className="block text-xs font-mono font-medium">
              {shift.startTime} – {shift.endTime}
            </span>
          </button>

          <div className="flex items-center shrink-0 -mr-1 -mt-1">
            {hasConflict && conflicts && (
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-11 shrink-0"
                    aria-label={`Ver ${conflicts.length} conflicto${conflicts.length !== 1 ? "s" : ""} LFT de ${shift.userName ?? "colaborador"}`}
                  >
                    <AlertTriangle
                      className={cn(
                        "h-4 w-4",
                        hasErrorConflict ? "text-destructive" : "text-warning-text"
                      )}
                      aria-hidden
                    />
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-72 p-3 space-y-2">
                  <p className="text-xs font-semibold text-foreground">
                    Alertas de cumplimiento LFT ({conflicts.length})
                  </p>
                  <ul className="space-y-1.5 text-xs">
                    {conflicts.map((conflict, idx) => (
                      <li
                        key={`${conflict.type}-${idx}`}
                        className={cn(
                          "rounded px-2 py-1 border",
                          conflict.severity === "error"
                            ? "bg-destructive/10 border-destructive/25 text-destructive"
                            : "bg-warning/10 border-warning/25 text-warning-text"
                        )}
                      >
                        {conflict.message}
                      </li>
                    ))}
                  </ul>
                </PopoverContent>
              </Popover>
            )}

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={cn("min-h-11 min-w-11 shrink-0", REVEAL_ON_INTERACTION)}
                  aria-label={`Acciones del turno de ${shift.userName ?? "colaborador"}`}
                >
                  <MoreHorizontal className="h-4 w-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem className="min-h-11" onClick={() => onEdit?.(shift)}>
                  <Edit className="h-4 w-4 mr-2" aria-hidden />
                  Editar
                </DropdownMenuItem>
                <DropdownMenuItem className="min-h-11" onClick={() => onDuplicate?.(shift)}>
                  <Copy className="h-4 w-4 mr-2" aria-hidden />
                  Duplicar
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => onDelete?.(shift)}
                  className="min-h-11 text-destructive"
                >
                  <Trash2 className="h-4 w-4 mr-2" aria-hidden />
                  Eliminar
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <div className="flex items-center justify-between gap-1">
          {shift.role ? (
            <span className="text-xs text-muted-foreground truncate">
              {shift.role}
            </span>
          ) : (
            <span />
          )}
          <Badge variant="outline" className="text-xs px-1.5 py-0 h-5 shrink-0">
            {getStatusLabel(shift.status)}
          </Badge>
        </div>

        {showBranchName && shift.branchName && (
          <span className="text-xs text-muted-foreground truncate">
            {shift.branchName}
          </span>
        )}
      </div>
    </div>
  );
});
