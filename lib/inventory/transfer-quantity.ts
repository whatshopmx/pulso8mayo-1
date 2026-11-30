/**
 * QSR-07 — contrato decimal único para las cantidades de transferencia.
 *
 * `inventory_transfer_items.{requested,approved,shipped,received}_quantity` son
 * `integer`, mientras los lotes (`inventory_batches`) y los conteos usan
 * `numeric(12,4)`. Un traslado de 1.5 kg no tenía soporte consistente: la
 * recepción exigía `Number.isSafeInteger` y redondeaba o rechazaba mercancía
 * real (P1-07 de la auditoría QSR).
 *
 * La unidad es la del artículo (`inventory_items.unit`) y la precisión es la
 * misma de los lotes: 4 decimales y hasta 8 dígitos enteros. Un valor con más
 * decimales se rechaza en lugar de redondearse en silencio: redondear cantidad
 * recibida altera el inventario de destino.
 */
import { ApiError } from "@/lib/api/error";

export const TRANSFER_QUANTITY_SCALE = 4;
export const TRANSFER_QUANTITY_MAX = 99_999_999.9999;

interface QuantityOptions {
    /** Nombre del campo tal como lo ve quien llama (`requestedQuantity`). */
    field: string;
    /** `true` sólo para cantidades que pueden ser cero (recibido). */
    allowZero?: boolean;
}

/**
 * Valida una cantidad de transferencia y la devuelve en la forma canónica de
 * `numeric(12,4)` ("1.5000"), lista para Drizzle.
 *
 * Acepta número o cadena numérica. Rechaza: no numérico, negativo, cero cuando
 * no corresponde, más de 4 decimales y valores fuera del rango de la columna.
 */
export function parseTransferQuantity(value: unknown, options: QuantityOptions): string {
    const { field, allowZero = false } = options;
    const texto = typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
    const numero = Number(texto);

    if (!texto || !Number.isFinite(numero)) {
        throw ApiError.badRequest(`${field}: la cantidad debe ser un número.`);
    }
    if (numero < 0) {
        throw ApiError.badRequest(`${field}: la cantidad no puede ser negativa.`);
    }
    if (numero === 0 && !allowZero) {
        throw ApiError.badRequest(`${field}: la cantidad debe ser mayor a cero.`);
    }

    // Escalar a la precisión de la columna sin tolerar pérdida de dígitos.
    const escala = 10 ** TRANSFER_QUANTITY_SCALE;
    const escalado = Math.round(numero * escala);
    if (Math.abs(numero * escala - escalado) > 1e-6) {
        throw ApiError.badRequest(`${field}: admite hasta ${TRANSFER_QUANTITY_SCALE} decimales.`);
    }
    if (escalado / escala > TRANSFER_QUANTITY_MAX) {
        throw ApiError.badRequest(`${field}: la cantidad excede el máximo admitido (${TRANSFER_QUANTITY_MAX}).`);
    }

    return (escalado / escala).toFixed(TRANSFER_QUANTITY_SCALE);
}

/** Compara dos cantidades ya validadas con la precisión de la columna. */
export function compareTransferQuantities(left: number, right: number): number {
    return Math.round(left * 10 ** TRANSFER_QUANTITY_SCALE) - Math.round(right * 10 ** TRANSFER_QUANTITY_SCALE);
}
