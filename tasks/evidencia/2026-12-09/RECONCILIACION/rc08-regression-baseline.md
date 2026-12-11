# RC-08.m1 — Comparación de los fallos globales

Fecha: 2026-12-10. Suite global registrada en 817f6e31; código de aplicación a252a983 + árbol compartido. No se acepta una suite global roja.

Se creó `.worktrees/rc08-baseline` detached en ffaa05e5308f02fd62c8b745775bbc6c2a188a29, con un junction a las dependencias instaladas; sin tocar el árbol de trabajo principal, sin credenciales ni bases remotas. Se seleccionaron exactamente los 26 archivos fallidos, con una guarda que rechaza otra cantidad. En ambos árboles se ejecutó:

`node <vitest>/vitest.mjs run --configLoader=bundle <26 archivos> --maxWorkers=1 --pool=threads --reporter=json --outputFile=<reporte local>`.

Ambos resultados: **254 pasan/85 fallan, exit 1**. Se compararon todos los fullName fallidos: **cero diferencias**. [Resultados y 85 casos por archivo](rc08-regression-comparison.json). Esto confirma que esos fallos ya se reproducen en el commit base; no demuestra equivalencia de todo el repositorio ni atribuye cambios locales previos a un autor.

Los fallos incluyen tablas/columnas ausentes en fixtures SQL, dobles que no contienen consultas vigentes, aserciones de contratos anteriores y casos de reglas de negocio. Se reparan por grupos pequeños, manteniendo las aserciones de negocio. No se cambian reglas ni se elimina cobertura para obtener verde.

Primera reparación m2: payee-finance-db necesita channel_commission_rates; treasury-invoice-source-db necesita payment_requests; production-finished-batch-db necesita inventory_batches.storage_location_id. RED confirmado en base y árbol actual: 16 + 3 + 5 fallos. Verificación focal posterior pendiente de su ficha.

El worktree se conserva para comparación. No se copió .env ni se ejecutaron migraciones remotas. RC-08 sigue abierta por las reparaciones/regresión pendientes, aunque tipos, build y smoke integrado pasan.
