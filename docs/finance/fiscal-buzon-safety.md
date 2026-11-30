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
