# SEC-05.nomina — Aceptar aislamiento de nómina

Fecha: 2026-11-28. Base: `abfa78e` + árbol local.

## Alcance y migración candidata

Complementa los lotes RLS de nómina y vacaciones (`0123_rls_nomina.sql`, `0163_nom02c1_vacation_runtime.sql`, `0164_nom02c1_vacation_history.sql`, `0165_nom02_adjustments_and_loans.sql`, `0168_nom05_payroll_obligations.sql`) con la migración candidata `drizzle/0181_sec05_nomina_inventario_rls.sql`:

- `propinas` (`company_id` directo + alcance opcional `app.current_branch_id`)
- `propina_asignaciones` (hija sin `company_id`: acotada vía `EXISTS` sobre `propinas`)
- `imss_files`, `imss_movements`, `vacation_accruals` (`company_id` directo)

Políticas fail-closed con `NULLIF(current_setting('app.current_company_id', true), '')::uuid` y `GRANT SELECT, INSERT, UPDATE, DELETE` condicional a `pulso_app` (sin `FORCE ROW LEVEL SECURITY`).

## Verificación V2 y V3

- **V2 (Neon aislado `pulso_app` NOBYPASSRLS):** `tests/integration/sec05-rls-runtime-db.test.ts` — **3/3**, exit 0 (`payroll_runs` con `0123` + `propinas`/`propina_asignaciones` con `0181` en transacción con rollback: fail-closed sin contexto, aislamiento de 2 empresas, alcance de sucursal `app.current_branch_id`, rechazo `42501` en escritura cruzada).
- **V3 (HTTP y alcance de sesión):** `tests/unit/security/sec05-http-scope-v3.test.ts` — **2/2**, exit 0 (`401`/`403` sin sesión, propagación exclusiva de `companyId` de sesión).
- **ESLint:** exit 0, 0 errores.

## Límites

- Migración candidata `0181_sec05_nomina_inventario_rls.sql` verificada en entorno aislado; sin aplicación al entorno operativo (`OPS-03`).
