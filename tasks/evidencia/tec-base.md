# TEC-01 · Línea base para pagos de Caja

El 31 de diciembre de 2026 se inició la implementación por solicitud del usuario. Alcance del piloto propuesto en tasks/plan.md. La activación, los límites, la caja física y la conciliación inicial siguen sujetos a validación operativa.

| Recorrido | Hecho que se debe preservar | Riesgo |
|---|---|---|
| Gasto manual | expense-service registra una aplicación MANUAL al publicar. El adaptador parte de PAYMENT_SOURCE. | EFECTIVO puede abonar el banco genérico. Sin publicación solo se actualiza el gasto. |
| Gasto en corrida | treasury-service confirma la partida. expense-adapter exige vínculo con banco activo y valida RFC. | No sustituir la ausencia de banco por caja. |
| Factura | purchase-adapter descuenta el pendiente y conserva la cuenta por pagar original. 0140_fc13_purchases exige banco en la póliza. | Una salida física exige contrato explícito también en la guarda SQL. |
| Transferencia | 0132_fc09_treasury_source protege la identidad bancaria y las exportaciones usan el número de origen. | Excluir efectivo en consultas, conciliación y descargas. |

El ingreso declarado en el corte y el conteo físico son distintos. cash-variance-alert-service compara ventas y conteo. El rol CASH de SALE_RECOGNIZED identifica el activo que recibe las ventas. Para el piloto contar solo líneas publicadas en la sucursal y RFC de la apertura. Un asiento retroactivo o una corrección que cambie la base exige nueva conciliación. No sumar el corte al mayor. Ejemplo de control en centavos por un gasto de 50000 ya reconocido, cargo 50000 al pasivo y abono 50000 al origen autorizado. Sin publicación impedir nuevas entregas del piloto.

## Verificación inicial

- 585 pruebas de 63 archivos pasaron con `pnpm test:unit tests/unit/finance`.
- La configuración de pruebas apunta a un host diferente del operativo. En expense-payment, purchases y sec05-tesoreria-rls-db, 68 casos quedaron sin ejecutar por timeout y error de cadena TLS en la conexión de pruebas. El segundo intento con NODE_USE_SYSTEM_CA=1 tampoco verificó la cadena. No se desactivó TLS.
- La verificación global de tipos previa reportó incidencias en variance, stock-count/cross-audit y suggested-orders. No se modifican esas rutas.
- Pendiente contrastar los cuatro recorridos con pólizas en la base aislada. Las pruebas locales complementan esa comprobación.
