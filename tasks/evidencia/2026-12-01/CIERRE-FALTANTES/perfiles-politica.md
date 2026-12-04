# CF-05.a — Especificación de permisos por perfil funcional (Finanzas, Compras, RH)

Fecha: 2026-12-02. Base: `73d963d4` (`chore/faltantes-acceptance`) + `lib/rbac/functional-profiles.ts` + `tests/unit/security/functional-profiles-policy.test.ts`.
Estado: **contrato puro y pruebas unitarias acreditados (V1)**; no aplica todavía enforcement en sesión/API/UI ni acepta las filas operativas `19.5`–`19.7` (reservado a `CF-05.b`–`CF-05.g`).

## Principios del contrato

1. **Una sola fuente de verdad:** `lib/rbac/functional-profiles.ts` define el catálogo `FUNCTIONAL_RESOURCE_ACTIONS`, la matriz `FUNCTIONAL_PROFILE_SPECS`, las reglas de segregación `APPROVAL_SEPARATION_RULES` y los evaluadores puros (`parseFunctionalProfile`, `hasFunctionalPermission`, `resolveFunctionalScope`, `canApproveDocument`, `canManageExceptionDomain`, `getFunctionalDataSensitivity`).
2. **Fail-closed absoluto (cero fallback a `ADMIN`):** Un perfil funcional ausente (`null`/`undefined`), vacío o desconocido (`"ADMIN"`, `"OWNER"`, `"FINANCE"`, etc.) devuelve `false` / `{ kind: 'NONE' }`. Ningún permiso omitido se hereda de `PERMISSIONS['ADMIN']`.
3. **Preservación de roles existentes:** `OWNER` y `SUPER_ADMIN` conservan sus facultades en `lib/permissions.ts` sin cambios. El rol operativo corporativo (`PER-01.operaciones`) no se mezcla con perfiles funcionales ausentes.
4. **Separación crear / aprobar / pagar (SoD):** Ningún perfil funcional crea, aprueba y ejecuta el pago del mismo documento. Toda aprobación exige `creatorUserId !== approverUserId` y coincidencia de `companyId`.

## Matriz de permisos por perfil funcional

| Recurso / Capacidad | `FINANZAS` (19.5) | `COMPRAS` (19.6) | `RH` (19.7) |
|---|---|---|---|
| `accounting` | `read, create, update, delete` | Denegado | Denegado |
| `treasury` | `read, create, update, reconcile, execute_payment` | Denegado | Denegado |
| `financial-summary` | `read, export` | Denegado | Denegado |
| `budgets` | `read, create, update, close` | Denegado | Denegado |
| `expenses` | `read, create, update, approve` | Denegado | Denegado |
| `billing` | `read` (`manage` solo `OWNER`/`SUPER_ADMIN`) | Denegado | Denegado |
| `suppliers` | Denegado | `read, create, update` | Denegado |
| `purchase-orders` | `read, approve` | `read, create, update, submit` | Denegado |
| `receiving` | Denegado | `read, create, update` | Denegado |
| `inventory` | Denegado | `read, create, update` | Denegado |
| `invoices-ap` | `read, approve` | `read, create` | Denegado |
| `employees` | Denegado (sin salarios/PII) | Denegado (sin salarios/PII) | `read, create, update, read_salary` |
| `attendance` | Denegado | Denegado | `read, create, update, approve` |
| `leave-vacations` | Denegado | Denegado | `read, create, update, approve` |
| `payroll` | `read_obligations` (solo obligaciones netas `NOM-05`) | Denegado | `read, create, update, approve, stamp, export` |
| `users` | Denegado | Denegado | `read, create, update` (según jerarquía) |
| `profile` (autoservicio) | `read, update` (alcance `OWN`) | `read, update` (alcance `OWN`) | `read, update` (alcance `OWN`) |
| `companies` / `branches` | `read` | `read` | `read` |
| `exceptions` | `read, update` (`BANK`, `BUDGET`, `INVOICE`) | `read, update` (`WASTE`, `RECEIVING`, `INVOICE`) | `read, update` (`ABSENCE`) |
| `reports` | `read, export` (solo su dominio) | `read, export` (solo su dominio) | `read, export` (solo su dominio) |
| `incidents` | `read, create` | `read, create` | `read, create` |
| `settings` / `executive` | Denegado | Denegado | Denegado |

## Alcance, sensibilidad de datos y segregación de funciones

- **Alcance (`resolveFunctionalScope`):**
  - Recursos de negocio autorizados: `COMPANY` (acotado al `companyId` del actor) o `BRANCH` si solicita un `branchId` perteneciente a su misma empresa.
  - `branchId` de otra empresa o permiso denegado: `{ kind: 'NONE' }`.
  - Autoservicio (`profile`): siempre `{ kind: 'OWN', companyId, userId }`.
- **Sensibilidad / Redacción (`getFunctionalDataSensitivity`):**
  - `FINANZAS`: `canReadFinancialPlaintext: true`, `canReadProcurementCosts: true`, `canReadEmployeeSalary: false`.
  - `COMPRAS`: `canReadProcurementCosts: true`, `canReadFinancialPlaintext: false`, `canReadEmployeeSalary: false`.
  - `RH`: `canReadEmployeeSalary: true`, `canReadFinancialPlaintext: false`, `canReadProcurementCosts: false`.
- **Aprobación y SoD (`APPROVAL_SEPARATION_RULES` / `canApproveDocument`):**
  - `PURCHASE_ORDER` y `AP_INVOICE`: crea `COMPRAS`, aprueba `FINANZAS` (`creatorUserId !== approverUserId`).
  - `EXPENSE` y `PAYMENT_EXECUTION`: opera `FINANZAS` con segregación (`creatorUserId !== approverUserId`).
  - `PAYROLL_SNAPSHOT`: crea y aprueba `RH` (dos actores distintos); `FINANZAS` únicamente lee obligaciones netas (`NOM-05`) y ejecuta/concilia el pago en tesorería.

## Recomendación de representación para CF-05.b

Para evitar migrar `roleEnum` prematuramente y mantener compatibilidad con los 7 roles de Better Auth / RLS:
- Persistir una columna opcional nullable `functional_profile` (o metadato autorizado en tabla `users` en DB, nunca en cookie/cabecera/payload del cliente) con valores `'FINANZAS' | 'COMPRAS' | 'RH'`.
- Cuando un actor tiene `functional_profile` asignado (o cuando una ruta requiere perfil funcional), el punto común de autorización (`lib/permissions.ts` / `lib/rbac/abac.ts`) evalúa `hasFunctionalPermission` y **bloquea cualquier degradación a `ADMIN`**.
- La decisión de esquema/migración exacta y su aplicación en el guard común se implementan y prueban en `CF-05.b`.

## Verificación ejecutada

| Comprobación | Comando | Resultado |
|---|---|---|
| Contrato de política (9 casos) | `node node_modules/vitest/vitest.mjs run tests/unit/security/functional-profiles-policy.test.ts --maxWorkers=1` | exit 0 — **9/9 PASS** (17 ms) |
| Regresión RBAC existente | `node node_modules/vitest/vitest.mjs run tests/unit/security/per01-eight-profiles-v3.test.ts lib/rbac/__tests__/permissions.test.ts --maxWorkers=1` | exit 0 — **33/33 PASS** (2 archivos) |
| ESLint | `node node_modules/eslint/bin/eslint.js lib/rbac/functional-profiles.ts tests/unit/security/functional-profiles-policy.test.ts` | exit 0 — **0 errores, 0 warnings** |
| TypeScript estricto focal | `node node_modules/typescript/bin/tsc --noEmit --skipLibCheck --strict --moduleResolution bundler --module esnext --target es2022 lib/rbac/functional-profiles.ts` | exit 0 — **0 errores** |

## Límites

- Este incremento acredita únicamente el contrato puro y sus pruebas unitarias (V1).
- No modifica `lib/db/schema/auth.ts`, `lib/permissions.ts`, `lib/rbac/abac.ts`, rutas API ni navegación UI.
- La persistencia del perfil y su enforcement en servidor corresponden a `CF-05.b`; los recorridos E2E reales a `CF-05.c/d/e`; navegación y cobertura completa a `CF-05.f/g`.
