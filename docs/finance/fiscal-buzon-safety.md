# Disponibilidad del buzón fiscal

El flujo legacy usa un RFC y certificados de prueba globales. La sincronización
HTTP se bloquea con `409` y código `FISCAL_BUZON_NOT_AVAILABLE` antes de contactar
al proveedor o persistir CFDI, hasta disponer de identidad fiscal por empresa y
razón social (QSR-13/14).

Para una prueba local aislada se requieren todas estas condiciones:

- `NODE_ENV=development` o `test`.
- `FISCALAPI_ENV=test`, credenciales de sandbox configuradas y URL exactamente
  `https://test.fiscalapi.com` (con o sin `/` final).
- `FISCAL_BUZON_TEST_COMPANY_ID` igual al ID de la empresa de pruebas autenticada.

No apuntar esa empresa ni el proceso de prueba a datos operativos. En producción
el flujo legacy permanece bloqueado incluso con esas variables configuradas.
No existe una variable que habilite el receptor global en producción.

Esto es contención, no implementación del buzón productivo ni reparación de datos
históricos. Lecturas y carga de CFDI por otros flujos mantienen su contrato actual.

Verificación: `pnpm test:unit tests/unit/fiscal/buzon-sync-access.test.ts`.

## Propiedad del CFDI (QSR-12)

La escritura por UUID sólo actualiza una fila cuyo `companyId` coincide con la
empresa de la operación. La condición está en el `ON CONFLICT DO UPDATE`, para
que una comprobación previa no deje una carrera entre dos sincronizaciones.
Un conflicto ajeno responde `409`, código `CFDI_SYNC_CONFLICT`, sin identificar
al propietario ni modificar su factura.

La conciliación de OC/gasto y los joins del listado también validan empresa. Las
referencias históricas ajenas no exponen nombres; esta protección no reconstruye
datos corruptos ni acredita por sí sola que una conciliación antigua sea válida.
El diagnóstico y reparación histórica siguen en QSR-06/15.

Pruebas:

- `pnpm test:unit tests/unit/fiscal`: 19 casos de acceso, actualización propia,
  conflicto de UUID, ingestas concurrentes, conciliación y referencias históricas.
- `pnpm test:integration tests/integration/qsr-fiscal-isolation-db.test.ts`:
  PostgreSQL real aislado, `pulso_app` sin superusuario ni bypass, contexto A/B,
  dos transacciones concurrentes y un único propietario coherente. Fixtures
  revertidos con rollback o limpieza acotada a los IDs creados por cada caso.
  Este spec usa TCP porque WebSocket no
  está disponible en el entorno de verificación; no cambia el driver de la app.

La prueba comprueba que el host de `TEST_DATABASE_URL` difiere del operativo
antes de provisionar el rol de pruebas. No ejecutar el spec contra producción.
