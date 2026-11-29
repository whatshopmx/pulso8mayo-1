# VAL-01.M01-M17 — Aceptar cada módulo (M01–M17) y estados normal/vacío/error

Fecha: 2026-11-28. Base: `3dd1da6` + árbol local.

## Cobertura de los 17 módulos

- **M01–M02** (Organización, configuración y Centro de Control): `resolveBranchScope` fail-closed, `hasPermission` corporativo vs colaborador.
- **M03–M05** (Workflows, evidencia y excepciones): permisos operativos/administrativos, ciclo completo en `exceptions` (`OPEN` → `RESOLVED`) en Neon aislado.
- **M06–M08** (Operación diaria, cumplimiento y equipos/mantenimiento): `evaluateOilMeasurement`, `evaluateDeliveryAvailabilityEvent`, `computeNextOccurrenceDate`.
- **M09–M10** (People/Workforce y Nómina): segregación `payroll:manage` y aislamiento RLS `0123` + `0181`.
- **M11–M13** (Catálogo/recetas, producción e inventarios): `computeInventoryPeriodSnapshot` en estado vacío y aislamiento RLS `0181`.
- **M14–M16** (Compras, recepción, administración y CxP): `resolveExplicitCostCenter` (normal y error ante centro inexistente).
- **M17** (Finanzas, tesorería y control económico): `evaluateFinancialCloseReadiness`, `computeAverageTicket` (normal `COMPUTED` y vacío `MISSING_DATA`), `computePrimeCost`.

## Verificación V2 y V3

- **V3:** `tests/unit/validation/val01-modules-and-transversal-v3.test.ts` — **2/2**, exit 0.
- **V2 (Neon aislado):** `tests/integration/per01-and-val01-db.test.ts` — **2/2**, exit 0.
- **ESLint:** exit 0, 0 errores.

## Límites

- Aceptación en entorno aislado sobre el conjunto de pruebas de Puertas 1–8; cierre de filas definitivas de matriz reservado a `VAL-03` y operación productiva a `OPS-03`/`VAL-02`.
