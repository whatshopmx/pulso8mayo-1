# PER-01 — Demostrar ocho perfiles (alcance empresa, sucursal y propio)

Fecha: 2026-11-28. Base: `3dd1da6` + árbol local.

## Perfiles verificados (8 hijos)

1. `PER-01.owner` (`OWNER`, alcance `COMPANY`)
2. `PER-01.operaciones` (`ADMIN`, alcance `COMPANY`)
3. `PER-01.supervisor` (`SUPERVISOR`, alcance `BRANCH`)
4. `PER-01.gerente` (`GERENTE`, alcance `BRANCH`)
5. `PER-01.finanzas` (`ADMIN`, alcance `COMPANY`)
6. `PER-01.compras` (`ADMIN`, alcance `COMPANY`)
7. `PER-01.rh` (`ADMIN`, alcance `COMPANY`)
8. `PER-01.colaborador` (`EMPLEADO`, alcance `OWN`)

## Verificación V2 y V3

- **V3 (RBAC/ABAC, rutas de navegación y fronteras HTTP):** `tests/unit/security/per01-eight-profiles-v3.test.ts` — **2/2**, exit 0 (matriz de permisos `hasPermission`, `ROUTE_PERMISSIONS`, `resolveResourceScope` fail-closed ante sucursal ajena, `resolveBranchScope` fail-closed sin `branchId`, jerarquía `DIRECTOR_OPS` y fronteras HTTP `403` vs `200` en `/api/finance/pnl/cost-centers`, `/api/inventory/par-configs` y `/api/operations/shift-handoffs`).
- **V2 (Neon aislado `pulso_app` NOBYPASSRLS):** `tests/integration/per01-and-val01-db.test.ts` — **2/2**, exit 0 (aislamiento de perfiles corporativos viendo solo su empresa vs perfiles de sucursal viendo exclusivamente su `branch_id` bajo `pulso_app` en transacción con rollback).
- **ESLint:** exit 0, 0 errores.

## Límites

- Verificación ejecutada en entorno aislado (HTTP handlers + Neon aislado bajo `pulso_app`); la verificación con despliegue productivo corresponde a `OPS-03`/`VAL-02`.
