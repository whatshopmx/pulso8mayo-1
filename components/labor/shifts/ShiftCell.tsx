"use client";

/**
 * ShiftCell Component
 * Displays a single shift in the weekly matrix with actions.
 *
 * Las acciones se revelan al pasar el cursor, pero ya no dependen de él: el
 * menú se renderiza siempre y sólo se atenúa visualmente en reposo. Antes el
 * `{isHovered && <DropdownMenu/>}` lo sacaba del DOM, así que en tablet (sin
 * hover) y por teclado las acciones de editar / duplicar / eliminar no existían.
 */

import { cn } from "@/lib/utils";
import { Shift } from "@/lib/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MoreHorizontal, Edit, Trash2, Copy, AlertTriangle, Plus } from "lucide-react";

interface ShiftCellProps {
  shift?: Shift;
  isEmpty?: boolean;
  onEdit?: (shift: Shift) => void;
  onDelete?: (shift: Shift) => void;
  onDuplicate?: (shift: Shift) => void;
  /** Celda vacía: crea un turno en ese día. */
  onAdd?: () => void;
  className?: string;
}

/** Se atenúa en reposo, pero aparece con hover, foco de teclado o puntero grueso. */
const REVEAL_ON_INTERACTION =
  "opacity-0 transition-opacity group-hover/cell:opacity-100 group-focus-within/cell:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100";

export function ShiftCell({
  shift,
  isEmpty = false,
  onEdit,
  onDelete,
  onDuplicate,
  onAdd,
  className,
}: ShiftCellProps) {
  if (isEmpty || !shift) {
    return (
      <button
        type="button"
        onClick={onAdd}
        className={cn(
          "h-20 w-full border-2 border-dashed border-muted rounded-md flex items-center justify-center",
          "text-muted-foreground text-sm",
          "hover:border-muted-foreground/50 hover:text-foreground transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:border-ring",
          className
        )}
      >
        <Plus className="mr-1 h-4 w-4" aria-hidden />
        Agregar turno
      </button>
    );
  }

  const hasConflict = false; // Will be computed by parent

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
        "group/cell relative h-20 p-2 border rounded-md transition-all",
        "hover:ring-2 hover:ring-primary/20 focus-within:ring-2 focus-within:ring-primary/20",
        getStatusColor(shift.status),
        hasConflict && "ring-2 ring-destructive",
        className
      )}
    >
      {/* Conflict indicator */}
      {hasConflict && (
        <div className="absolute -top-1 -right-1">
          <AlertTriangle className="h-4 w-4 text-destructive" aria-hidden />
        </div>
      )}

      {/* Shift content */}
      <div className="flex h-full flex-col justify-between">
        <div className="flex items-start justify-between">
          <span className="min-w-0 flex-1 font-medium text-sm truncate">
            {shift.userName}
          </span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className={cn("size-9 -mr-1 -mt-1 shrink-0", REVEAL_ON_INTERACTION)}
                aria-label={`Acciones del turno de ${shift.userName ?? "colaborador"}`}
              >
                <MoreHorizontal className="h-4 w-4" aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => onEdit?.(shift)}>
                <Edit className="h-4 w-4 mr-2" aria-hidden />
                Editar
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onDuplicate?.(shift)}>
                <Copy className="h-4 w-4 mr-2" aria-hidden />
                Duplicar
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => onDelete?.(shift)} className="text-destructive">
                <Trash2 className="h-4 w-4 mr-2" aria-hidden />
                Eliminar
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <div className="flex items-center justify-between gap-1">
          <span className="text-xs font-mono">
            {shift.startTime} - {shift.endTime}
          </span>
          <Badge variant="outline" className="text-xs px-1 py-0 h-4">
            {getStatusLabel(shift.status)}
          </Badge>
        </div>

        {shift.role && (
          <span className="text-xs text-muted-foreground truncate">{shift.role}</span>
        )}
      </div>
    </div>
  );
}
