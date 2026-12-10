# RC-08 — Doble de configuración del productor

Fecha: 2026-12-10. Base 811cc9f4 + árbol compartido.

La ampliación de pruebas de recordatorios encontró cuatro fallos de cron-sales-cut-reminder al leer db.query.tenantOperatingConfig.findFirst, ausente en el doble. Se agrega únicamente esa lectura sin override persistido. Se ejecuta el servicio real de configuración y su fallback Case-A, incluyendo la cadencia real DAILY; no se modifica el cron ni se simula la decisión de enviar.

RED: 4 fallos/9 pasan en producer-migration. GREEN: 13/13, 8.86 s. Se conservan las aserciones de deduplicación, ausencia de corte/gerente y entrega a la cola. ESLint dirigido exit 0. Sin envíos externos ni acreditación de entrega final al destinatario.
