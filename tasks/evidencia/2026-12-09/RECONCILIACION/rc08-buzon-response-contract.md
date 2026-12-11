# RC-08.m3e — Código de rechazo de Buzón productivo

Fecha: 2026-12-11. Base ee38055a + árbol compartido. Una expectativa de prueba.

El caso FISCALAPI_ENV=production esperaba NOT_AVAILABLE, aunque la guarda productiva devuelve CREDENTIALS_REQUIRED cuando faltan credenciales. Ese mismo fallo se reprodujo en ffaa05e5: no fue introducido por RC-08.i. Se especifica el código de ese caso, conservando NOT_AVAILABLE para los siete casos de sandbox no aislado. Todos siguen exigiendo 409 y cero llamadas al proveedor/persistencia.

GREEN: buzon-sync-access + buzon-access, **15/15, exit 0**, 3.51 s; ESLint del archivo exit 0. Sin requests remotos, credenciales ni emisión fiscal. Resueltos focalmente 55 de los 85 fallos originales; 30 y la suite completa siguen pendientes.
