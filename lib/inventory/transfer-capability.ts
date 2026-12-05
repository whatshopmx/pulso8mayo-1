/**
 * QSR-04 / INV-REM-09 — control de envío y recepción de transferencias.
 *
 * La trazabilidad por lote, caducidad y costo (`inventory_transfer_allocations`,
 * QSR-08/09) y las correcciones de merma en tránsito / RLS (`INV-REM-09`) ya
 * están implementadas, por lo que la capacidad queda **habilitada por defecto**.
 *
 * Se conserva `PULSO_INVENTORY_TRANSFER_TRACEABILITY=0` (o `false`) como
 * kill-switch de emergencia si alguna vez se requiere pausar envíos y
 * recepciones en servidor sin desplegar código.
 */
import { ApiError } from "@/lib/api/error";

export const TRANSFER_TRACEABILITY_FLAG = "PULSO_INVENTORY_TRANSFER_TRACEABILITY";

export type TransferWriteAction = "ship" | "receive";

export const TRANSFER_TRACEABILITY_BLOCKED_CODE = "INVENTORY_TRANSFER_TRACEABILITY_PENDING";

const BLOCKED_REASON =
    "El envío y la recepción de transferencias están temporalmente deshabilitados por configuración del servidor. Puedes crear, aprobar y rechazar transferencias y consultar el historial.";

export interface TransferCapability {
    /** `true` por defecto (habilitado); `false` solo si el kill-switch está en `0`/`false`. */
    enabled: boolean;
    /** Acciones de escritura que mueven stock y están cerradas. */
    blockedActions: TransferWriteAction[];
    code: string;
    /** Texto listo para mostrar; vacío cuando la capacidad está habilitada. */
    reason: string;
}

function isFlagEnabled(value: string | undefined): boolean {
    if (value === undefined || value.trim() === "") return true;
    const normalized = value.trim().toLowerCase();
    return normalized !== "0" && normalized !== "false";
}

/**
 * Estado efectivo de la capacidad. Acepta un env explícito para que las pruebas
 * no dependan del entorno del proceso.
 */
export function getTransferCapability(env: Record<string, string | undefined> = process.env): TransferCapability {
    const enabled = isFlagEnabled(env[TRANSFER_TRACEABILITY_FLAG]);
    return {
        enabled,
        blockedActions: enabled ? [] : ["ship", "receive"],
        code: enabled ? "INVENTORY_TRANSFER_TRACEABILITY_ENABLED" : TRANSFER_TRACEABILITY_BLOCKED_CODE,
        reason: enabled ? "" : BLOCKED_REASON,
    };
}

/**
 * Guarda de servidor para las escrituras que mueven stock. Se llama tanto en el
 * servicio (`shipTransfer`/`receiveTransfer`, donde vive la transacción) como en
 * la ruta, para que ninguno de los dos sea un punto de bypass.
 *
 * Falla con 503 (`code` accionable) en lugar de un 500: no es un error del
 * usuario ni del servidor, es una capacidad retirada a propósito.
 */
export function assertTransferWriteEnabled(
    action: TransferWriteAction,
    env: Record<string, string | undefined> = process.env,
): void {
    const capability = getTransferCapability(env);
    if (capability.enabled) return;
    throw new ApiError(capability.reason, 503, {
        code: capability.code,
        action,
        blockedActions: capability.blockedActions,
    });
}
