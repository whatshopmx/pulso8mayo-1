# Equipos — T10 a T12

Continuación autorizada del plan. Se conectaron alertas persistidas, registro de garantías y detección periódica de vencimientos. No se ejecutaron migraciones, escrituras en bases remotas ni envíos externos.

## Resultado funcional

- La pestaña de alertas consulta datos reales ACTIVE/ACKNOWLEDGED y distingue error, vacío, solo lectura y ausencia de alcance. Empresa, sucursal, rol y actor se resuelven en servidor; las referencias relacionadas se unen también por empresa/sucursal para evitar filtraciones de nombres.
- Reconocer y resolver son operaciones transaccionales con bloqueo, auditoría y reintento estable. Resolver exige notas; una transición terminal contradictoria devuelve conflicto. La interfaz exige confirmación válida del servidor y refresca los datos persistidos.
- El adaptador de excepciones actualiza los metadatos del estado de origen cuando una alerta termina. Esto no verifica ni cierra automáticamente la excepción: la certificación conserva su flujo propio.
- Agregar garantía abre un formulario conectado al expediente. Valida fechas reales y ordenadas, proveedor, límites numéricos y documentos HTTP/HTTPS o rutas locales válidas. El expediente conserva garantías históricas y calcula vigencia por fecha civil, incluyendo todo el día de vencimiento.
- La solicitud lleva una clave idempotente por formulario. El servidor deriva un ID estable por empresa/equipo/clave y bloquea primero el equipo. Reintentar los mismos datos devuelve el registro existente; cambiar cualquier campo con la misma clave devuelve conflicto. Si se pierde la confirmación, el formulario permanece abierto y conserva la clave para reintentar sin duplicar.
- Un cron Inngest horario, exportado en el registro existente, revisa garantías ACTIVE. Umbral cero significa el día del vencimiento. También recupera vencimientos pendientes tras una ejecución omitida. Garantías ya vencidas al registrarse quedan históricas sin alerta retroactiva; equipos dados de baja no generan alertas nuevas.
- Cada garantía tiene un ID determinista de alerta respaldado por la clave primaria existente. Inserción, marca de aviso y actualización de vigencia son atómicas. Los reintentos conservan reconocimientos y no reabren alertas terminales. Al vencer, el texto de una alerta pendiente se actualiza sin borrar su auditoría.

## Descomposición aplicada

Se separaron los incrementos compartidos y de verificación para respetar el tamaño del plan: T10.1 acceso/rutas/servicio; T10.2 interfaz y proyección de excepciones; T10V contratos; T11.1 contrato/servicio/ruta; T11.2 formulario/expediente; T12 cron y registro; T11V/T12V integración y navegador. El servicio específico evita ampliar la lógica interna de EquipmentService. No fue necesaria una migración de unicidad: se utiliza la PK de alertas.

## Verificación

| Verificación | Resultado |
|---|---|
| `pnpm.cmd test:unit tests/unit/equipment lib/services/__tests__/equipment-scope.test.ts lib/services/__tests__/exception-adapters.test.ts` | Exit 0: 119 pruebas, 16 archivos. |
| `pnpm.cmd exec vitest run --configLoader bundle --config vitest.equipment.config.ts` | Exit 0: 36 casos SQL/rutas en PostgreSQL embebido. |
| `pnpm.cmd exec playwright test --config playwright.equipment.config.ts` | Exit 0: 11 recorridos aprobados en la ejecución final, incluida confirmación perdida, reintento y conservación de pestaña. |
| TypeScript focalizado, `.tmp/equipment-phase4-tsconfig.json`, heap 8 GB | Exit 0, incluida la comprobación final después de los ajustes de confirmación y pestaña. No certifica tipos del repositorio completo. |
| ESLint focalizado | Exit 0 en código nuevo, rutas, cron, adaptador y contratos; repetición final aprobada. |
| `git diff --check` | Exit 0. |
| `pnpm.cmd run build`, heap 8 GB y acceso de red autorizado | Exit 1 en revisión de tipos: `app/api/sales/cuts/[id]/batches/route.ts:71:28`. `AccessContext.userBranchId` es opcional y `assertCutInScope` exige la propiedad. Archivo ajeno a esta entrega y no modificado aquí. El error actual aparece antes del bloqueo del helper registrado en la fase anterior; no se declara resuelto aquel diagnóstico. |

SQL cubre alcance entre empresas/sucursales, referencias inconsistentes sin exposición de nombres, repetición y contradicción de transiciones, preservación del estado de excepciones, dos garantías por activo, reintentos simultáneos con clave estable, cambio de datos opcionales en una clave reutilizada, rollback ante fallo, umbral cero, límites civiles en México, actualización de aviso reconocido al vencer, no reapertura de alertas resueltas y exclusión de bajas.

Navegador cubre alertas y contadores reales, resolución persistida tras recarga, error de lectura distinto de vacío, solo lectura/NONE, alta de garantía, documentos e historial, confirmación perdida y reintento sin duplicados. Se repiten además los recorridos previos de edición, programación y cierre.

## Límites y siguientes pasos

PGlite ejecuta SQL y transacciones con una conexión embebida. Las pruebas intercaladas no certifican carreras entre conexiones PostgreSQL independientes, RLS ni el esquema desplegado: esto sigue en T18. Navegador usa componentes reales con HTTP/sesión controlados; no certifica autenticación Next completa ni cron desplegado en Inngest Cloud. El fixture de excepciones solo permite comprobar la proyección, sin sustituir su ciclo de certificación.

Alertas legadas con IDs arbitrarios y sin vínculo inequívoco a una garantía requieren diagnóstico y conciliación en T18; no se fusionan por texto ni se modifica producción. No se añadieron canales de WhatsApp/correo.

T10–T12 implementadas en `1cabfd99` y `7c97044f`. El checkpoint global permanece abierto por el error de tipos de Ventas y los límites descritos. Próxima fase: T13–T15, cierre de cumplimiento, rango visible del calendario y separación de mediciones.
