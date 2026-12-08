/**
 * Matemática pura del reparto de propinas — extraída de
 * `lib/services/propinas-service.ts` para poder property-testearla sin DB.
 *
 * ⚠️ COMPORTAMIENTO CONGELADO (hallazgo Task 9, 2026-08-24):
 * el reparto usa `Math.floor(pool / n)` y reporta
 * `distributed = perStaff × n`, así que el residuo `pool % n` se EVAPORA:
 * con pool=100 y n=3 reparte 99 y el header guarda distributedCents(99) ≠
 * totalPoolCents(100). Al ser dinero, la corrección (repartir el residuo
 * entre los primeros `pool % n` empleados) requiere aprobación humana — ver
 * tasks/todo.md y propinas-distribution.test.ts.
 */

/** Asignación individual resultado del reparto. */
export interface PropinaAsignacionCalculada {
  userId: string;
  assignedAmountCents: number;
}

/** Resultado completo del reparto equitativo en centavos. */
export interface PropinasReparto {
  /** Monto que recibe cada integrante (floor del cociente). */
  perStaffAmountCents: number;
  /** Suma realmente asignada (= perStaff × n). */
  totalDistributedCents: number;
  /** Una asignación por integrante, todas por el mismo monto. */
  asignaciones: PropinaAsignacionCalculada[];
}

/**
 * Reparte `totalPoolCents` en partes IGUALES entre `staffIds`.
 *
 * Espejo exacto de la aritmética histórica del servicio (Math.floor), con
 * una salvaguarda nueva: lista vacía lanza RangeError (el servicio ya lo
 * validaba antes de llegar aquí).
 */
export function distributeEqualCents(
  totalPoolCents: number,
  staffIds: readonly string[]
): PropinasReparto {
  if (staffIds.length === 0) {
    throw new RangeError(
      "No hay empleados registrados en esta sucursal para distribuir propinas."
    );
  }

  const perStaffAmountCents = Math.floor(totalPoolCents / staffIds.length);
  const totalDistributedCents = perStaffAmountCents * staffIds.length;

  return {
    perStaffAmountCents,
    totalDistributedCents,
    asignaciones: staffIds.map((userId) => ({
      userId,
      assignedAmountCents: perStaffAmountCents,
    })),
  };
}

export interface WeightedStaffInput {
  userId: string;
  hoursWorked: number;
}

export interface WeightedPropinaAsignacion extends PropinaAsignacionCalculada {
  hoursWorked: number;
}

export interface WeightedPropinasReparto {
  totalDistributedCents: number;
  perStaffAmountCents: number;
  asignaciones: WeightedPropinaAsignacion[];
}

/**
 * Reparte `totalPoolCents` de forma proporcional a `hoursWorked` usando el
 * método de resto mayor (Hamilton) con desempate determinista por `userId`.
 * Garantiza conservación exacta de centavos: sum(assignedAmountCents) === totalPoolCents.
 */
export function distributeWeightedCents(
  totalPoolCents: number,
  staff: readonly WeightedStaffInput[]
): WeightedPropinasReparto {
  if (staff.length === 0) {
    throw new RangeError(
      "No hay empleados registrados en esta sucursal para distribuir propinas."
    );
  }
  if (!Number.isInteger(totalPoolCents) || totalPoolCents < 0) {
    throw new RangeError("El monto de propinas debe ser un entero en centavos >= 0.");
  }

  const normalized = staff.map((s) => ({
    userId: s.userId,
    hoursWorked: s.hoursWorked > 0 ? s.hoursWorked : 0,
  }));
  const totalHours = normalized.reduce((acc, s) => acc + s.hoursWorked, 0);

  // If all hours are 0, fall back to equal weights (1 each)
  const effectiveWeights = normalized.map((s) => ({
    ...s,
    weight: totalHours > 0 ? s.hoursWorked : 1,
  }));
  const totalWeight = effectiveWeights.reduce((acc, s) => acc + s.weight, 0);

  const provisional = effectiveWeights.map((s) => {
    const exact = (totalPoolCents * s.weight) / totalWeight;
    const base = Math.floor(exact);
    return {
      userId: s.userId,
      hoursWorked: s.hoursWorked,
      base,
      remainder: exact - base,
    };
  });

  const baseSum = provisional.reduce((acc, p) => acc + p.base, 0);
  const residualCents = totalPoolCents - baseSum;

  const rankedIndices = provisional
    .map((p, idx) => ({ idx, remainder: p.remainder, userId: p.userId }))
    .sort((a, b) => {
      if (b.remainder !== a.remainder) return b.remainder - a.remainder;
      return a.userId.localeCompare(b.userId);
    });

  const extraByIdx = new Set<number>(
    rankedIndices.slice(0, residualCents).map((r) => r.idx)
  );

  const asignaciones: WeightedPropinaAsignacion[] = provisional.map((p, idx) => ({
    userId: p.userId,
    hoursWorked: p.hoursWorked,
    assignedAmountCents: p.base + (extraByIdx.has(idx) ? 1 : 0),
  }));

  const totalDistributedCents = asignaciones.reduce(
    (acc, a) => acc + a.assignedAmountCents,
    0
  );

  return {
    totalDistributedCents,
    perStaffAmountCents: Math.floor(totalPoolCents / staff.length),
    asignaciones,
  };
}
