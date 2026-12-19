# AF-10 y CP-AF-09 — Documentos, URL Firmada y Validación (`04.04`, `04.05`, `04.06`)

- **Commit de código y pruebas:** `2b77da4e` (`chore/consolidado-reconciliacion-20261210`)
- **Build verificado (candidato aislado `.worktrees/af04-validation`):** `1C6r9rr4mSwUY_liVeOtK`
- **Archivos tocados (5):**
  1. `lib/documents/document-access.ts`
  2. `app/api/documents/route.ts`
  3. `app/api/documents/url/route.ts`
  4. `app/api/documents/validate/route.ts`
  5. `tests/unit/documents/documents-access.test.ts`

## Hallazgo y remediación

La auditoría de documentos de empleados y validación (`04.04–04.06`) detectó IDOR y omisiones de RBAC/alcance por sucursal:
- `GET /api/documents` y `GET /api/documents/url`: sólo filtraban por `companyId`; cualquier `EMPLEADO` podía leer y descargar URLs firmadas de documentos confidenciales de compañeros (`documentId`, `userId`, `documentType`), y un `GERENTE` de Sucursal A2 podía acceder a documentos de Sucursal A1.
- `POST /api/documents` y `DELETE /api/documents`: `READONLY` podía subir documentos propios y los cheques hardcodeados `ADMIN`/`GERENTE` bloqueaban a `OWNER` y `SUPER_ADMIN`.
- `PATCH /api/documents/validate` y `GET /api/documents/validate`: bloqueaban a `OWNER`/`SUPER_ADMIN` y no validaban alcance de sucursal para `GERENTE`.

### Cambios aplicados
- `lib/documents/document-access.ts`: capa compartida de autorización (`requireDocumentActor`, `assertCanManageDocuments`, `assertCanReadTeamDocuments`, `resolveDocumentBranchFilter`, `assertTargetUserInDocumentScope`, `assertDocumentInScope`) que otorga alcance corporativo a `SUPER_ADMIN`/`OWNER`/`ADMIN`, alcance por sucursal a `GERENTE`/`SUPERVISOR`, sólo propios a `EMPLEADO` y sólo lectura a `READONLY`.
- `app/api/documents/route.ts`: `GET` acotado por titular/rol/sucursal; `POST` bloquea `READONLY`, habilita `OWNER`/`SUPER_ADMIN` y valida pertenencia del empleado destino; `DELETE` exige `assertCanManageDocuments` + `assertDocumentInScope`.
- `app/api/documents/url/route.ts`: exige `assertDocumentInScope(actor, document, 'read')` antes de firmar la URL en R2.
- `app/api/documents/validate/route.ts`: `PATCH` y `GET` exigen `assertCanManageDocuments`, parseo JSON seguro (`400`), `assertDocumentInScope` y `resolveDocumentBranchFilter`.

## Verificación

- **RED (`tests/unit/documents/documents-access.test.ts`):** 3 fallan / 0 pasan (`EMPLEADO` par `200`→`403`, `GERENTE` A2 `200`→`403`, `READONLY` upload `200`→`403`).
- **GREEN (`tests/unit/documents/documents-access.test.ts`):** 3/3 pasan.
- **ESLint (`--max-warnings=0`):** 0 errores, 0 advertencias en los 5 archivos.
- **TypeScript + Next.js Build (`.worktrees/af04-validation`):** `next build` exitoso, Build ID `1C6r9rr4mSwUY_liVeOtK`.
- **Resumen CP-AF-09 (lote `AF-08`–`AF-10`):**
  - `AF-08` (`03.07`, commit `ff81ab9f`, regresión workflows 279/279).
  - `AF-09` (`04.01–04.03`, commit `d9e13b91`, M04 2/2, limpieza PostgreSQL `closed: true`).
  - `AF-10` (`04.04–04.06`, commit `2b77da4e`, Build `1C6r9rr4mSwUY_liVeOtK`).

## Alcance y límites

Este incremento cierra técnicamente `AF-10` (`04.04`, `04.05`, `04.06`) y el checkpoint `CP-AF-09` en candidato aislado. Los endpoints restantes de documentos (`upload` y `compliance`) continúan en `AF-11` (`04.07`, `04.08`). No certifica aceptación operativa ni puertas finales `RC-18`/`RC-19`.
