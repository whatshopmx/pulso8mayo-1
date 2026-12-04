# CF-05.b — Aplicación del perfil funcional persistido en el punto de autorización común

Fecha: 2026-12-02. Base: `73d963d4` (`chore/faltantes-acceptance`) + `lib/permissions.ts` + `lib/rbac/abac.ts` + `tests/unit/security/functional-profiles-enforcement.test.ts`.
Estado: **enforcement en autorización común y pruebas unitarias acreditados (V1)**; la persistencia física en columna de BD (`0188_users_functional_profile.sql`) y los recorridos integrados Next/Better Auth/Neon corresponden a `CF-05.c/d/e` y `CF-40`.

## Cambios implementados

1. **Evaluación unificada en `lib/permissions.ts`:**
   - `resolveAuthoritativeFunctionalProfile(persistedProfile)` distingue estrictamente `VALID` (`FINANZAS` | `COMPRAS` | `RH`), `UNSET` (`null`/`undefined`) e `INVALID` (cualquier cadena vacía o desconocida, incluyendo `"ADMIN"`).
   - `hasActorPermission(actor, resource, action, { requireFunctionalProfile })` aplica la matriz de `lib/rbac/functional-profiles.ts` cuando un `ADMIN` porta un perfil funcional persistido, falla cerrado (`false`) ante perfiles `INVALID` o ante `ADMIN` con perfil `UNSET` cuando `requireFunctionalProfile: true`, conserva intactas las facultades de `OWNER`/`SUPER_ADMIN` y del `ADMIN` operativo corporativo cuando no se exige perfil funcional, y bloquea cualquier elevación de roles inferiores (`GERENTE`, `SUPERVISOR`, `EMPLEADO`, `READONLY`).
   - `hasFunctionalActorPermission(actor, resource, action)` evalúa capacidades del catálogo funcional (`treasury`, `purchase-orders`, `suppliers`, `receiving`, `invoices-ap`, `budgets`, `expenses`, `employees`, `attendance`, `leave-vacations`, `payroll:read_obligations`) exigiendo perfil funcional válido para `ADMIN` (cero fallback a `ADMIN`) y preservando `OWNER`/`SUPER_ADMIN`.

2. **Punto de autorización común en `lib/rbac/abac.ts`:**
   - `AccessContext` incorpora `functionalProfile?: string | null`, leído exclusivamente mediante `readPersistedFunctionalProfile(session.user)` (identidad persistida en servidor por Better Auth). Ignora explícitamente cabeceras HTTP (`x-functional-profile`, `x-pulso-functional-profile`, `x-user-role`), cookies y payload del cliente.
   - `evaluateAccess` aplica `hasActorPermission` en el paso 1 y refuerza las compuertas de clasificación `SENSITIVE` y `FINANCIAL` en el paso 3 usando `getFunctionalDataSensitivity` (`FINANZAS` bloqueado en `SENSITIVE`/salarios; `COMPRAS` y `RH` bloqueados en `FINANCIAL`).
   - `requirePermissionApi` acepta `requireFunctionalProfile?: boolean` y propaga el perfil persistido desde sesión.
   - `requireFunctionalPermissionApi(resource, action, opts)` provee la frontera común de APIs para `CF-05.c/d/e` con verificación de perfil persistido, `companyId` y clasificación `SENSITIVE`/`FINANCIAL`.

## Decisión de compatibilidad con BD

- No se modificó `lib/db/schema/auth.ts` ni se aplicó migración DDL en este incremento para no romper consultas `SELECT` de Better Auth contra bases que aún están en `0187` (incluyendo el entorno de `CF-04`). Cuando se habilite la columna persistida `users.functional_profile` en BD (migración aditiva dedicada + `additionalFields` en `lib/auth.ts`), `readPersistedFunctionalProfile` la leerá automáticamente sin cambiar la lógica de autorización.

## Verificación ejecutada

| Comprobación | Comando | Resultado |
|---|---|---|
| Enforcement CF-05.b (5 casos) | `node node_modules/vitest/vitest.mjs run tests/unit/security/functional-profiles-enforcement.test.ts --maxWorkers=1` | exit 0 — **5/5 PASS** (33 ms) |
| Suite completa RBAC + CF-05.a/b | `node node_modules/vitest/vitest.mjs run tests/unit/security/functional-profiles-policy.test.ts tests/unit/security/functional-profiles-enforcement.test.ts tests/unit/security/per01-eight-profiles-v3.test.ts lib/rbac/__tests__/ --maxWorkers=1` | exit 0 — **16/16 archivos, 182 passed \| 1 todo** |
| ESLint | `node node_modules/eslint/bin/eslint.js lib/permissions.ts lib/rbac/abac.ts tests/unit/security/functional-profiles-enforcement.test.ts` | exit 0 — **0 errores, 0 warnings** |
| TypeScript global | `node --max-old-space-size=4096 node_modules/typescript/bin/tsc --noEmit` | exit 0 — **0 errores** |

## Límites

- Verifica la lógica de autorización común y el aislamiento contra manipulación de cabeceras/cookies en pruebas unitarias con sesión simulada.
- No adopta todavía los guards en rutas individuales de Finanzas, Compras o RH ni acredita recorridos E2E reales contra Next+Better Auth+Neon (eso corresponde a `CF-05.c`, `CF-05.d`, `CF-05.e`, `CF-05.f` y `CF-05.g`).
