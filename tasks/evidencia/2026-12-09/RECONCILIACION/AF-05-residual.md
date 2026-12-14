# AF-05.e1 — Suficiencia residual de Audit Trail

Actualización posterior 2026-12-14: [AF-05.e3](AF-05-branch.md) completa alta/edición/baja HTTP de sucursales con motivo, autor, snapshots públicos atómicos, alta recuperable e historial propio (359/359 unitarias, M01 4/4 y build/tipos/lint sin errores en aislado). [AF-05.e2](AF-05-company.md) había completado nombre/RFC. La matriz inferior conserva el diagnóstico previo a esas correcciones. Métodos legados/escritores directos y consulta integrada siguen en e4/e5; 01.06 y el padre permanecen parciales.

Fecha local 2026-12-13. Base aa2b68a5. Responsable CF-08. Revisión de contrato y fuentes; sin cambios de aplicación, consultas a operación ni aceptación nueva. AF-05.e y 01.06 permanecen parciales.

## Criterio y resultado

01.06 exige «Audit Trail: quién cambió qué, cuándo y por qué». Su brecha histórica pide unificar logs y exigir actor, antes/después, fecha y motivo en acciones críticas. [H09 de la investigación de noviembre](../../../../docs/2026-11-11-investigacion-plan-faltantes.md) exige contrastar cada caller; no atribuye cobertura global a una firma genérica. [AUD-02](../../2026-11-11/AUD-02/README.md) acredita un catálogo de acciones críticas de inventario, laboral, excepciones y finanzas. El catálogo actual incluye además LEAVE_ENTITLEMENT; la ficha de noviembre es histórica.

**Resultado:** la evidencia de [AF-05.d](AF-05-reason.md) basta para el PUT de configuración operativa, pero no para aceptar toda 01.06. No se extiende AUD-02 automáticamente a las rutas de empresa/sucursal. Tampoco se considera que todo cambio descriptivo de nombre/dirección sea una acción financiera o laboral crítica por compartir pantalla. Los cambios de propiedad/responsable de sucursal sí afectan visibilidad y merecen un contrato explícito de auditoría de seguridad antes del cierre.

| Recorrido revisado | Garantía observada en las fuentes | Brecha y siguiente hijo |
|---|---|---|
| PUT operating-config | Motivo validado, actor de sesión, diff por campo, transacción configuración/tope/logs, bloqueo por empresa y caché tras commit. Consulta reciente autorizada. | Cubierto en d dentro de su alcance; reutilizar 239 unitarias/M01 3/3 y versión de esa ficha. No repetir gates sin cambio. |
| PUT company → CompanyService.updateCompany | Ruta estricta limita nombre/RFC, empresa/permiso desde sesión. Servicio ejecuta UPDATE con updatedAt y devuelve fila. | No recibe actor/motivo ni inserta historial. e2 debe cubrir el recorrido completo sin inventar motivos históricos. RFC aquí es dato capturado: no se acredita validación fiscal normativa. |
| POST branches → createBranch | Empresa forzada desde tenant; valida responsable/franquiciatario propios y crea fila. | No recibe actor/motivo ni escribe auditoría organizativa. Contrato de alta y proyección pública pendientes e3. |
| PATCH branches/id → updateBranch | Empresa en WHERE; valida responsable y propiedad final. OWNED elimina franchiseeUserId. | Lectura/validación/escritura no comparten una transacción de auditoría ni registran antes/después. e3 debe cubrir cambios de visibilidad y sus carreras, no sólo nombre. |
| DELETE branches/id → deleteBranch | Baja lógica active=false con empresa en WHERE. | No registra actor/motivo/estado anterior. Incluir baja e idempotencia en e3, sin tratarla como borrado físico. |
| upsertTenantOperatingConfig | Acepta executor opcional; sin él escribe directamente e invalida caché. Con él el caller confirma e invalida. | Es primitiva de persistencia, no servicio auditado: no tiene actor/motivo ni bloqueo propio. La ruta cubierta sí proporciona transacción. e4 debe caracterizar usos antes de cambiar firma o afirmar que existe un bypass HTTP. |
| GET audit/logs | Proyecta workflowInstances e incidents; limita empresa y devuelve sus estados. | No consulta config_change_logs ni demuestra cambios de empresa/sucursal. e5 debe integrar lectura autorizada con procedencia y contrato común; un 200 vacío aquí no acepta 01.06. |
| GET operating-config/history | Allowlist de configuración/cortesías y empresa de sesión; máximo 100, UI últimos 50; autor ajeno sin nombre. | No incluye nombre/RFC, sucursales ni todas las bitácoras críticas. Mantener ese alcance hasta integrar e5. |

Fuentes: [ruta empresa](../../../../app/api/company/route.ts), [CompanyService](../../../../lib/services/company-service.ts), [alta de sucursal](../../../../app/api/branches/route.ts), [edición/baja](../../../../app/api/branches/[id]/route.ts), [BranchService](../../../../lib/services/branch-service.ts), [primitiva config](../../../../lib/services/tenant-config-service.ts), [catálogo AUD-02](../../../../lib/services/audit-service.ts), [lector general](../../../../app/api/audit/logs/route.ts) y [lector config](../../../../app/api/company/operating-config/history/route.ts).

## Límites del rastreo y contrato para correcciones

CodeGraph devolvió las clases CompanyService/BranchService y sus fuentes. Las consultas de callers de updateCompany/updateBranch/upsertTenantOperatingConfig no devolvieron enlaces indexados; no se interpreta eso como ausencia de usos. Las llamadas ruta→servicio descritas arriba están presentes en los archivos concretos revisados. No se afirma un inventario exhaustivo de callers legados ni se modifica su contrato sin caracterización. [Manifest de fuentes](af05-residual-source-manifest.json).

Para e2/e3, definir primero sujeto estable (empresa/sucursal), acción, empresa y sucursal, actor del servidor, campos antes/después, fecha de inserción y motivo. Excluir tokens de invitación, secretos y datos de usuarios ajenos de payloads y consulta. Las mutaciones y el evento comparten transacción; fallo al auditar revierte el negocio. Probar tenant/rol positivos y negativos, cambios reales frente a repetición, rollback/reintento y solicitudes simultáneas. La UI debe permitir completar el motivo en el mismo incremento que lo exige el servidor.

La unificación de e5 debe conservar procedencia, permisos y significado de cada log: consultar mediante una proyección común no equivale a migrar físicamente todas las tablas. No copiar eventos de workflows como sustituto de diffs inexistentes ni reconstruir razones/identidades pasadas. Delimitar dominios y paginación antes de afirmar cobertura total; mantener 01.06 parcial si falta alguno requerido.

Los hijos e2–e5 son correctivos pendientes, cada uno debe dividirse antes de implementar en incrementos coherentes de máximo cinco archivos incluyendo pruebas. Esta revisión no adopta un esquema nuevo ni aplica migraciones. La clasificación y los criterios anteriores orientan la corrección; no prueban su implementación.

## Evidencia reutilizada y registro

AF-04 conserva permisos/tenant y CRUD aislados de empresa/sucursal; no había acreditado su auditoría. AF-05.d conserva atomicidad, motivo e historial reciente de configuración, build -iY-o3VCXVYeSpq8kYqvY, unitarias 239/239, M01 3/3 y tipos/lint sin errores. No se suman esos casos ni se atribuyen a una versión de aplicación nueva.

Inventario: sólo cambian cuatro campos de revisión de 01.06; comparación con snapshot previo confirma los otros 238 requisitos intactos, las quince columnas históricas idénticas, 239 IDs únicos y cero cambios operativos. Las 214 aceptaciones documentales del mapa se conservan. VAPP no aplica a esta revisión documental. RC-18/RC-19 y puerta final siguen abiertos.

Validación seleccionada y ejecutada: `node node_modules/tsx/dist/cli.mjs scripts/validate-faltantes.ts`, exit 0, 239 filas / 86 tareas / 128 hijos / 214 aceptados / 0 errores. `node node_modules/vitest/vitest.mjs run --configLoader bundle tests/unit/faltantes-traceability.test.ts --maxWorkers=1 --pool=threads`, exit 0, 11/11. Se conserva la advertencia existente de Vite sobre el futuro configLoader native; no es un fallo de los casos. Se comprueba diff antes del commit. No se repite build/E2E por documentación.
