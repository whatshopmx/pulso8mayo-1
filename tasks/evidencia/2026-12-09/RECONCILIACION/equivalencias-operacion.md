# RC-04 — Equivalencias de operación, finanzas y validación

Fecha: 2026-12-10. Base documental `43ac6b35`, árbol compartido. Estado: **reconciliación documental**, sin aceptación operativa. Completa RC-02/03; ninguna casilla de octubre se actualiza por inferencia.

## Inventarios 217 y 239

[cruce-217-239.csv](cruce-217-239.csv) conserva literalmente los 217 IDs/requisitos de audits/2026-10-17-sistema/requisitos.csv y relaciona sus destinos sin modificar ambos originales:

- 205 filas Mxx-yy → xx.yy; 204 mantienen exactamente el requisito. M02-01 reformula «sucursales del grupo» a «ocho sucursales»: se conserva la diferencia y no se acepta el alcance por renumerar.
- Las 12 filas T-206–217 se desglosan explícitamente en 20 destinos: ventas/ticket/cortes; mix; cuatro agregadores; comisiones/settlements/depósitos/diferencias; ocho perfiles.
- Total: 217 IDs originales únicos → 225 destinos únicos. Los otros 14 de la matriz de 239 son 05.C1–C7, 08.C1–C4, 18.F1, 20.1/20.2. Son requisitos explícitos adicionales; no «22 faltantes de implementación».
- La matriz histórica docs/matriz-cumplimiento-sistema-2026-10-17.csv ya tiene 239 IDs. Noviembre mantiene esos 239: no es el mismo archivo que el inventario de auditoría de 217. Cada uno conserva su identidad.
- Limpieza/sanitización/faltas/yield/variance se repiten entre módulos: el emparejamiento usa módulo+ID y cotejo de requisito, nunca solo texto. La comparación solo por texto encontró diez ambigüedades; no se utilizaron para asignar destinos.

## Correspondencia de criterios

Fuentes de aceptación: tasks/todo-implementacion-faltantes.md y fichas enlazadas por su mapa execution, con versión y entorno originales. Las rutas de evidencia indicadas debajo son relativas a tasks/. Cierre «aislado» no equivale a operación ni certifica la versión actual.

| ID original / criterios conservados | Destino posterior y evidencia declarada | Salida aplicable |
|---|---|---|
| BASE-01: HEAD/diff/entorno/matriz | P0-00/01 y CF-01; RC-01 crea línea base nueva | Cubierto documentalmente para iniciar; ninguna aceptación de funcionalidad. |
| TRACK-01: estados por evidencia, duplicado banca | P0-02/03, VAL-03; RC-02–06 | Equivalencias y tracker de estado separados; RC-06 hace actualización individual. |
| OPS-01: journal/esquema/rol y reversión | P0-04, SEC-00, OPS-03; evidencia CF-01/03 | Histórico no fija runtime actual; RC-07/12–18. Journal local 0190 no implica migración remota. |
| OPS-02.<dominio>: RLS padre/hijas, sin contexto, pool y HTTP/jobs | SEC-05.tesoreria/nomina/inventario/resto y sus hijos; fichas 25–28 nov | Reutilizar cada prueba por tabla/recorrido; F.1 no cierra F.2; RC-12/13 conserva auth inicial/jobs y grants efectivos. |
| OPS-03: aplicación por lote/entorno/rol y sanity/reversión | OPS-03 ficha 28-nov: 0156–0182; CF-01 refiere paquete QSR 0185–0187 | No reaplicar ni asumir ausentes; RC-07 actualiza destino, RC-17/18 cambia solo paquete revisado y autorizado. |
| NOM-01: unidad salarial, moneda/vigencias y no recalcular aprobado | NOM-01; evidencia/2026-11-11/NOM-01/README.md, eba576d | Aceptación aislada histórica; CF-17 por fila 10.* y versión. |
| NOM-02.<familia>: asistencia/falta/festivo, extra, vacaciones/incidencias, ISR/IMSS/préstamos y costo | NOM-02.a/b/c1/c2/d1/d2/d3/e + NOM-06; fichas 11–24 nov | Cada familia tiene sucesor propio y criterio de completitud; c1.history resuelve fuentes verificadas al corte. No sustituye días extraordinarios DIA-02D. |
| NOM-03: aprobación/snapshot, carrera e invalidación | NOM-03; evidencia/2026-11-24/NOM-03/README.md | Versiones y huella congeladas; CF-17/10.08–10.10 acepta recorrido real vigente. |
| NOM-04: exportación y CFDI mismo snapshot, fallo/reintento | NOM-04.a/b; fichas 24/25 nov | Aislado con proveedor determinista; sandbox remoto pendiente RC-10, filas 10.11/10.12. |
| NOM-05: obligación única, pago parcial/repetido y conciliación | NOM-05; evidencia/2026-11-25/NOM-05/README.md | Estado CFDI distinto de pago; CF-17/10.14 + tesorería y RC-11/19. |
| REC-03A: dry-run por lote sin inventar saldos/conteos | REC-03A; evidencia/2026-11-27/REC-03A/README.md | 17 V1/6 Neon declarados; acepta protocolo/diagnóstico aislado, no corrección física en operativo. |
| REC-03B: conteo/unidad/actor/motivo/aprobador distintos y ajuste único | REC-03B; evidencia/2026-11-27/REC-03B/README.md | Protocolo aislado; cada lote real requiere evidencia y autorización del lote. Ninguna corrección operativa nueva en RC. |
| REC-TEMP: temperatura según almacenamiento y excepción autorizada | No hay sucesor REC-TEMP exacto en noviembre; OPE-03/recepción y casos 05.C1 complementan | G-REC-TEMP: recepción con temperatura exigible, excepción justificada y permisos; CF-22/15.* y CF-25, no sustituir por aceite/producción. |
| REC-VAL: conservar valor al convertir unidad/costo recibido | No hay sucesor REC-VAL exacto; fuentes de recepción/stock existentes | G-REC-VAL: oráculo recepción/unidad→cantidad/costo/valor total antes/después, dos empresas y rollback; CF-22. |
| INV-01: corrección/reintento venta y consumo atómicos | INV-01.a/b/c/d y árbol de recovery/storage/coverage; evidencia/2026-11-22/INV-01.d/accepted.md | API/UI Next real aisladas documentadas; conservar requisitos de corrección histórica y evidencia suficiente. CF-18/11.* y CF-34. |
| INV-02: dueño/versión/vigencia del consumo | INV-02 y hijos contract/schema/publish/snapshot/apply; evidencia/2026-11-22/INV-02/accepted.md | No cambiar significado histórico ni consumir dos veces; dependencias PROD-01.b conservadas. |
| PROD-01: lote/genealogía/costo con consumo atómico | PROD-00 → PROD-01.a/b; fichas 22-nov accepted.md | a crea elaborado; b consume solo elaborado/genealogía sin doble descuento. CF-19/12.*. |
| PROD-02: workflow/prep/hold-time al modelo acordado | PROD-02; evidencia/2026-11-22/PROD-02/accepted.md | Orden/resultados/UI conectados, requiere versión vigente y job aplicable; no borrar legado por inferencia. |
| INV-03: conteo/revisión/ajuste único, actores distintos y conteo obsoleto | INV-03; evidencia/2026-11-28/INV-03/README.md | Aislado con 403/409/carrera; lotes heredados siguen REC-03B. Conteo físico real separado. CF-20/13.*. |
| INV-04: costo/varianza congelados por período/procedencia | INV-04; evidencia/2026-11-28/INV-04/README.md | Reapertura versionada y auditoría, sin recalcular historia por costo actual; CF-18/20 y finanzas aplicables. |
| EXC-02: comparar legacy/canónico y flag reversible | EXC-01.rls/01 y EXC-02; fichas 16-nov | Sync y paridad no acreditan acciones UI completas; EXC-05 posterior complementa. CF-12. |
| EXC-03A: lifecycle concurrente/segregación/verificación | EXC-03.a + EXC-05; evidencia/2026-11-26/EXC-03.a/README.md | Carrera y auditoría atómica, verificador distinto y capacidades UI; CF-12/25–31 por caso real. |
| EXC-03B: SLA recuperable y terminales | EXC-03.b; evidencia/2026-11-26/EXC-03.b/README.md | Reloj/reintento/carrera declarados; jobs runtime actual RC-13/18, no por select o INSERT directo. |
| EXC-04.<dominio>: merma/presupuesto/ausencia/banco | EXC-04.merma/presupuesto/ausencia/banco; fichas 26–28 nov | Conservar owner/umbral/fuentes/idempotencia/cierre con evidencia por dominio. No convertir todo OPEN→RESOLVED en aceptación de negocio. |
| BAN-01/04: importación/matching/reversa egreso | BAN-01 y BAN-04; fichas 25-nov | CSV sintético demuestra lógica aislada; archivo bancario real RC-11. Confirmación manual, conciliación y asiento separados. |
| BAN-05/06: venta/payout/depósito y corrección | BAN-05, BAN-06.a/b; fichas 25-nov | Identidades/fechas/importes, sugerir≠confirmar, agrupado no soportado explícito y reversa FC-12 sin borrar hecho; CF-24/34. |
| FIN-01: saldo de cuenta/conciliado/proyección | FIN-01; evidencia/2026-11-25/FIN-01/README.md | Sin ancla no hay saldo absoluto aparente; proyección etiquetada; CF-24/17.*. |
| FIN-02A: contrato cierre/reintento/reapertura | FIN-02.a; evidencia/2026-11-28/FIN-02.a/README.md | No confundir con FIN-02B; DRAFT/CLOSED/REOPENED, motivo/versiones y bloqueo/provisional. |
| FIN-02B: lectura histórica P&L | FIN-02.b; evidencia/2026-11-28/FIN-02.b/README.md | Snapshot v1 conserva fuentes y costo laboral; v2 al reabrir, no datos vivos. CF-24. |
| VAL-01.<modulo>: fila/tarea/estado/prueba/entorno/fecha | VAL-01.M01-M17 y transversal; fichas 28-nov, base 3dd1da6 | Sus 2/2+2/2 son pruebas agregadas de contratos/DB, no aceptación individual de 239 filas. CF-08–36/AF exige fichas por criterio. |
| VAL-02: jornada completa, 3/8/15 sucursales, restauración y jobs | VAL-02 ficha 29-nov, base 19ab8f1; consulta sintética <5000ms y SAVEPOINT | No certifica carga concurrente integrada, restore de rama ni piloto humano. CF-37/38/39/41 → RC-14/15/16/19. La escala 3/8/15 es sucursales, no número de usuarios. |

RC-02 cubre FIS-01/02/03, AGU-01/02/03/04 y DIA-01/02; RC-03 cubre LEG-01/02/03, REF-01–06, IMSS-LINK y P2.<ID>. Esta tabla completa los otros encabezados: ningún ID original queda sin documento de equivalencia o pendiente explícito.

## Brechas adicionales de recepción

G-REC-TEMP y G-REC-VAL mantienen íntegros sus criterios de tabla. Cada uno es aceptación S/M: ficha, hasta dos pruebas focales y tracker (máximo cuatro archivos); depende de RC-08/09 y recorrido CF-22. Verificación VUNIT de reglas/conversiones y VDB/VE2E de recepción con sesión y oráculo de movimientos/valor; normal/vacío/error y autorización/alcance. Si aparece defecto, crear hijo correctivo de máximo cinco archivos; no reimplementar recepción por ausencia de ID sucesor.

## Verificación nueva

- Import-Csv: auditoría 217, matriz histórica 239, matriz noviembre 239; las identidades de cada archivo se conservan.
- Generación del cruce: transformación explícita por módulo, selección de 12 T por tabla revisada; se rechaza ID sin destino o destino no único. Relectura exige 217 originales y 225 destinos únicos.
- Los 14 destinos adicionales se listaron por diferencia de conjuntos, no por porcentaje.
- VDOC RC-01: 0 errores, 11/11; no cambió el mapa de noviembre. Cada aceptación futura conserva versión/entorno de su evidencia, no el mero estado del tracker.
- Ninguna escritura DB/operativa, conteo físico, pago ni proveedor real. VAPP no aplica a esta equivalencia documental.

## Decisión de escala corregida

El plan RC inicial describía 3/8/15 usuarios. Los planes de octubre/noviembre y la fila 20.2 hablan de sucursales. Se corrigen RC-14/15 para fijar tres escalas de sucursales y acordar separadamente usuarios/concurrencia y mezcla. No se conserva esa sustitución de unidad para facilitar la prueba.
