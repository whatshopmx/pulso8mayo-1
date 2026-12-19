# AF-11 — Cierre Técnico M04: Carga y Cumplimiento Documental (`04.07`, `04.08`)

- **Commit de código y pruebas:** `fd57bbc7` (`chore/consolidado-reconciliacion-20261210`)
- **Build verificado (candidato aislado `.worktrees/af04-validation`):** `ROdF37iX4Ieq2W9QZhn6Q`
- **Archivos tocados (3):**
  1. `app/api/documents/upload/route.ts`
  2. `app/api/documents/compliance/route.ts`
  3. `tests/unit/documents/documents-upload-compliance-access.test.ts`

## Hallazgo y remediación

Para cerrar el bloque M04 (`04.01–04.08`), se auditaron los dos endpoints restantes de `app/api/documents/`:
- `POST /api/documents/upload`: permitía a `READONLY` subir documentos propios, bloqueaba a `OWNER`/`SUPER_ADMIN` por chequeo hardcodeado `ADMIN`/`GERENTE`, y no validaba pertenencia a la empresa ni a la sucursal del `userId` destino (un `GERENTE` podía subir documentos para empleados de otra sucursal o empresa).
- `GET /api/documents/compliance`: carecía por completo de RBAC y alcance por sucursal; cualquier `EMPLEADO` podía volcar el padrón de cumplimiento y PII (nombre, correo, rol, documentos) de toda la empresa o consultar a un compañero por `?userId=`, y un `GERENTE` podía consultar otra sucursal.

### Cambios aplicados
- `app/api/documents/upload/route.ts`: usa `requireDocumentActor` + `assertTargetUserInDocumentScope(actor, requestedUserId, 'upload')` (bloquea `READONLY` `403`, bloquea `GERENTE` sobre otra sucursal `403` y usuario ajeno de otra empresa `404`, habilita `OWNER`/`SUPER_ADMIN`) y acota `branchId` según rol.
- `app/api/documents/compliance/route.ts`: cuando recibe `?userId=`, exige `assertTargetUserInDocumentScope(actor, userId, 'read')` (permite autoconsulta a `EMPLEADO`, bloquea compañeros `403`); en consulta general exige `assertCanReadTeamDocuments` + `resolveDocumentBranchFilter` (acotando automáticamente a `GERENTE`/`SUPERVISOR` a su sucursal y rechazando `?branchId=` ajeno con `403`).

## Verificación

- **RED (`tests/unit/documents/documents-upload-compliance-access.test.ts`):** 2 fallan / 0 pasan (`EMPLEADO` obtenía `200` al volcar compliance empresarial y `READONLY` obtenía `200` en `POST /api/documents/upload`).
- **GREEN (`tests/unit/documents/`):** 2/2 archivos, **5/5 pruebas pasan** (`AF-10` + `AF-11`).
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 3 archivos.
- **TypeScript + Next.js Build (`.worktrees/af04-validation`):** `next build` exitoso, Build ID `ROdF37iX4Ieq2W9QZhn6Q`.

## Alcance y límites

Este incremento completa la remediación técnica en candidato aislado de todo M04 (`AF-09` `d9e13b91`, `AF-10` `2b77da4e`, `AF-11` `fd57bbc7`). No certifica aceptación operativa ni reemplaza `AF-12` (`05.01–05.03` — Excepciones, incidentes y acciones correctivas) ni las puertas finales `RC-18`/`RC-19`.
