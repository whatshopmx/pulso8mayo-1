/**
 * QSR-04 — contención del envío y la recepción de transferencias.
 *
 * P0-01 (auditoría 2026-11-30): al enviar, FEFO descuenta varios lotes pero la
 * partida conserva sólo el `batchId` del lote con mayor asignación; al recibir
 * se crea un único lote con ese número, su caducidad y sin `unitCost`. El
 * resultado es mercancía con identidad sanitaria y costo falsos.
 *
 * Mientras QSR-08/QSR-09 persisten la asignación por lote y la recepción por
 * lote, las dos escrituras que mueven stock quedan cerradas en servidor. La
 * lectura, la creación, la aprobación y el rechazo siguen disponibles: no
 * mueven inventario y conservan el historial y la evidencia de lo ya ocurrido.
 *
 * La capacidad se habilita sólo de forma explícita con
 * `PULSO_INVENTORY_TRANSFER_TRACEABILITY=1`; cualquier otro valor (incluido el
 * env ausente) falla cerrado. La UI del listado lee el mismo estado desde
 * `GET /api/inventory/transfers` para no ofrecer un botón que el servidor va a
 * rechazar.
 */
import { ApiError } from "@/lib/api/error";

export const TRANSFER_TRACEABILITY_FLAG = "PULSO_INVENTORY_TRANSFER_TRACEABILITY";

export type TransferWriteAction = "ship" | "receive";

export const TRANSFER_TRACEABILITY_BLOCKED_CODE = "INVENTORY_TRANSFER_TRACEABILITY_PENDING";

const BLOCKED_REASON =
    "El envío y la recepción de transferencias están deshabilitados mientras se corrige la trazabilidad de lotes, caducidades y costo (QSR-08/09). Puedes crear, aprobar y rechazar transferencias y consultar el historial.";

export interface TransferCapability {
    /** `true` sólo cuando la asignación por lote y el costo se persisten completos. */
    enabled: boolean;
    /** Acciones de escritura que mueven stock y hoy están cerradas. */
    blockedActions: TransferWriteAction[];
    code: string;
    /** Texto listo para mostrar; vacío cuando la capacidad está habilitada. */
    reason: string;
}

function isFlagOn(value: string | undefined): boolean {
    if (!value) return false;
    return value === "1" || value.trim().toLowerCase() === "true";
}

/**
 * Estado efectivo de la capacidad. Acepta un env explícito para que las pruebas
 * no dependan del entorno del proceso.
 */
export function getTransferCapability(env: Record<string, string | undefined> = process.env): TransferCapability {
    const enabled = isFlagOn(env[TRANSFER_TRACEABILITY_FLAG]);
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
