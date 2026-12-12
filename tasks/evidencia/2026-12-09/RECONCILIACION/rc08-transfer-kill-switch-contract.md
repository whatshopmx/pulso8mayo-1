# RC-08.m4a — Interruptor vigente de transferencias

Fecha: 2026-12-11. Base 43c553bf + árbol compartido. Sólo dos archivos de pruebas.

El commit previo b89a15ca habilitó ship/receive por defecto tras INV-REM-09 y conservó 0/false para contención de emergencia. Las pruebas antiguas seguían suponiendo bloqueo por omisión y mensaje de trazabilidad pendiente. No se cambia esa decisión del producto ni el flag operativo.

Se separan los mismos ocho valores ya probados entre los dos que bloquean (0/false) y los seis que mantienen la capacidad habilitada. Los casos de bloqueo de ruta/servicio fijan el flag a 0 y siguen exigiendo 503 antes de leer/abrir transacción, con acción/código y cero llamadas de escritura. El mensaje ahora señala la configuración del servidor. Los casos habilitados y la denegación EMPLEADO se conservan.

GREEN: transfer-service-containment + transfer-containment, **23/23, exit 0**, 4.75 s; ESLint exit 0. Resuelve nueve fallos heredados sin modificar el número de casos. No acredita la trazabilidad física, costos, RLS ni un cambio de configuración de despliegue. Resueltos focalmente 78 de 85 fallos; quedan siete y la suite global.
