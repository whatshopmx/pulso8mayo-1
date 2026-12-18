# AF-05.e4b2c2 — UUID canónico en escritura IMSS

Cierre técnico aislado de captura IMSS; código y pruebas en **ec8f0bf9**. Continúa [e4b2d](AF-05-imss-history.md); no cierra AF-05 ni la revisión parcial 01.06. Contexto SQL/RLS de getConfig/updateConfig permanece en e4b2c3.

## Defecto reproducido

PostgreSQL devuelve UUID en minúsculas. El servicio utilizaba el identificador recibido como clave de un Map y buscaba después con el identificador SQL. Con una clave en mayúsculas obtenía ausencia de valor y escribía NULL. El contrato HTTP admitía esas mayúsculas.

RED SQL: seis fallos y 21 aprobaciones en 27 casos. Confirma pérdida del registro, duplicados con distinta caja, comparación del alcance y tres representaciones fuera del contrato (sin guiones, llaves o espacios). RED contra API autenticada y build anterior `mmdM3gSkVa2tv402PTaOQ`: PATCH devuelve 200 y SQL almacena NULL en lugar de M1234567890, partiendo de L1234567890. Base y rol temporales cerrados. Evidencia: af05-imss-uuid-unit-red.log y af05-imss-uuid-e2e-red.log, con sus resultados JSON.

## Corrección delimitada

Tres archivos de aplicación/pruebas: servicio IMSS, prueba SQL de atomicidad y M01. El servicio valida UUID estándar y convierte a minúsculas antes de construir el lote y comprobar alcance o resolver captura abreviada. Los duplicados conservan el último valor. El historial utiliza el sujeto SQL canónico; actor y motivo conservan sus contratos. Se rechazan destinos ajenos y formatos no admitidos sin escrituras parciales. No introduce migración ni modifica políticas operativas.

## Validación final

Se conservan tres intentos fallidos de M01, sin contarlos como GREEN: primero ocho casos pasan pero el cierre del proceso agota su espera; después el caso inicial supera 120 s y 240 s durante lecturas/guardados paralelos de configuración. Los tres fixtures eliminaron base y rol. Evidencias `af05-imss-uuid-e2e-teardown-attempt`, `af05-imss-uuid-e2e-timeout-attempt` y `af05-imss-uuid-e2e-timeout240-attempt`, cada una con log sanitizado y resultado JSON. La ejecución final usa el mismo build, fuera del entorno restringido, con `--timeout=600000`; conserva aserciones y fuentes. Termina 8/8, exit 0 y cierre completo, en 4.6 minutos; el caso inicial tarda un minuto y el nuevo caso de UUID 8.4 segundos. No se presenta una ejecución con error de infraestructura como aprobada.

Se verifica un candidato aislado de 72 fuentes, con las excepciones de esquema y soportes compartidos ya declarados en e4b2d. No equivale a certificar el árbol compartido completo. GREEN: **439/439 pruebas en 27 archivos**, **M01 8/8** y **13/13 integraciones PostgreSQL**. Lint sin advertencias, tipos independientes y build, todos con exit 0. Build **6b1YLnQC8PBWqOh3fw3sn**, igual al ejecutado por M01. Ambos fixtures PostgreSQL cerraron sus bases y roles temporales; no se ejecutó migración operativa.


Evidencia: [unitarias](af05-imss-uuid-unit-green.log), [M01](af05-imss-uuid-e2e-green.log), [integraciones](af05-imss-uuid-integration-green.log), [lint](af05-imss-uuid-lint-green.log), [tipos](af05-imss-uuid-types-green.log), [build](af05-imss-uuid-build-green.log), [resultados y limpieza](af05-imss-uuid-green-results.json) y [72 fuentes](af05-imss-uuid-source-manifest.json). El collector exige conteos, marcadores de UUID e historial, nuevo build común, hashes de aplicación coincidentes y limpieza cerrada.

Inventario: sólo cuatro campos de revisión de 01.06; 239 IDs únicos, quince columnas históricas y otras 238 filas preservadas. VDOC exit 0/cero errores (239/86/128/214) y trazabilidad 11/11, exit 0. AF-05 y 01.06 siguen parciales; contexto SQL/RLS del servicio en c3, otros writers e4c-f, consulta integrada/paginación general e5 y puertas operativas permanecen pendientes. Sin despliegue.
