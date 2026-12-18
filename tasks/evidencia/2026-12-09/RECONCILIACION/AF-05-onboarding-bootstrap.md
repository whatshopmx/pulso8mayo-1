# AF-05.e4e — Bootstrap onboarding/companies: atomicidad, repetición y usuario ya asociado

Cierre técnico aislado de **AF-05.e4e**, código y pruebas **96b825fc**, cuatro archivos. Continúa [AF-05.e4d2](AF-05-blind-count.md). **AF-05** y **01.06** permanecen parciales (pendientes `e4f`, `e5` y aceptación operativa).

## Contrastado de callers previos

La búsqueda literal en `app/`, `lib/`, `scripts/` y `tests/` confirmó únicamente dos callers de `CompanyService.createCompany`: `app/api/onboarding/route.ts` y `app/api/companies/route.ts`. Se conserva la firma pública `CompanyService.createCompany(data, ownerUserId?)` para compatibilidad con callers legados.

## Reproducción (RED)

Antes de este incremento:
- `POST /api/companies` lanzaba `new Error("Unauthorized")` devolviendo `500` en lugar de `401`.
- `POST /api/onboarding` aceptaba `branchName` en blanco (`200`) y ejecutaba `createCompany`, `createBranch` y `users.update` fuera de una transacción común; ante fallo de sucursal dejaba una empresa huérfana en base.
- Ni `POST /api/onboarding` ni `POST /api/companies` comprobaban si el usuario ya pertenecía a una empresa (`companyId !== null`), permitiendo reasociación destructiva y duplicados en peticiones paralelas (`[200, 200]`).

RED focal en `tests/unit/company/onboarding-bootstrap.test.ts`: **5 fallan / 0 pasan**.

## Corrección (GREEN)

Cuatro archivos registrados en alcance:
- `lib/services/company-service.ts`: agrega `CompanyService.bootstrapCompany({ company, ownerUserId, initialBranch? })` en una sola transacción: bloquea la fila del usuario con `FOR UPDATE`, rechaza usuario inexistente (`404`) o ya asociado (`companyId !== null` → `409`), crea `companies`, `tenant_operating_config` (`onConflictDoNothing`, sin fabricar motivos históricos para defaults), sucursal inicial opcional (`active: true`) y actualiza `users` atómicamente; mantiene la siembra best-effort de festivos LFT fuera de la transacción. `createCompany(data, ownerUserId?)` delega en `bootstrapCompany` cuando recibe `ownerUserId` y conserva su firma pública.
- `app/api/onboarding/route.ts`: valida JSON y `companyName`/`branchName` no vacíos (`400`) antes de tocar BD y delega todo el alta inicial a `CompanyService.bootstrapCompany`.
- `app/api/companies/route.ts`: responde `401` con `ApiError.unauthorized()`, valida JSON (`400`) y delega a `CompanyService.createCompany(data, session.user.id)` con el mismo guard transaccional `FOR UPDATE` + `409`.
- `tests/unit/company/onboarding-bootstrap.test.ts`: **5 casos** PGlite verificando `401` sin sesión en ambas rutas, `400` con nombres vacíos sin empresa huérfana, `409` para usuario ya asociado sin mutar membresía, rollback completo/reintento ante fallo de inserción de sucursal y serialización de repetición paralela (`[200, 409]`).

## Cierre verificado (candidato aislado `.worktrees/af04-validation`)

- **Unitarias focales y regresión completa**: **484/484 pasan en 34 archivos** (incluye **5/5** en `onboarding-bootstrap.test.ts`), exit 0.
- **ESLint (`--max-warnings=0`)** sobre los 4 archivos: **0 errores / 0 advertencias**, exit 0.
- **Build de producción (`next build`, incluye chequeo TypeScript completo)** en candidato aislado: **Build `bK8NwYBj76wh_MIQjUtP_`**, exit 0.

## Límites de alcance

Este incremento cierra el bootstrap `onboarding`/`companies` (`e4e`). Quedan pendientes suscripción simulada/emisión de invitación (`e4f`), consulta integrada (`e5`) y aceptación operativa.
