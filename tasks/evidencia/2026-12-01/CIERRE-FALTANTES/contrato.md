# CF-02 — Contrato de aceptación de faltantes

Fecha: 2026-12-01. Base: `a8c9ffb3` (aplicación en `fdf6e48d`, después solo planificación). Estado: **contrato documental preparado y decisión funcional confirmada**; no acepta filas operativas ni los nuevos perfiles.

## Inventario individual

[inventario-239.csv](inventario-239.csv) contiene exactamente las 239 identidades de la matriz original, sin duplicados, con requisito, estado de origen, aceptación histórica, responsable de ejecución CF, evidencia existente y brecha por fila. No modifica ni recalifica automáticamente la matriz o las aceptaciones históricas del mapa.

`Registro_HEAD_entorno_comandos` remite al registro `execution` de las tareas de cada fila en `tasks/mapa-implementacion-faltantes.json`: allí están HEAD completo, entorno, comprobaciones y comandos de la evidencia original. Los archivos `Evidencia_tareas` se comprobaron existentes al generar el inventario. La existencia del archivo y un exit 0 no prueban la suficiencia funcional de su contenido; eso se decide por ficha individual.

El responsable de ejecución es una tarea CF concreta. El responsable de aceptación es el responsable operativo del módulo/perfil, cuya persona debe identificarse antes del piloto; no se inventó un cliente o aprobador humano. El ejecutor prepara los resultados y el responsable valida su uso real en CF-41.

## Barra por fila

1. Identidad conservada: requisito, tareas que lo implementan, rol/capacidad y alcance aplicable. Reutilizar evidencia válida con versión y entorno explícitos; una prueba agregada sobre otro módulo no basta.
2. Normal, vacío y error/recuperación, permiso positivo y negativo, separación de empresa/sucursal/propiedad según aplique. Para recorridos integrados: Next + sesión real + API interna real + PostgreSQL; R2 e Inngest de prueba cuando participen. SQL directo únicamente como fixture u oráculo.
3. Resultado durable y verificable: IDs, estado previo/posterior, auditoría, idempotencia y concurrencia cuando el requisito las demande, comandos con exit y limpieza. Una fila fallida queda pendiente y abre corrección pequeña.

Una prueba unitaria puede acreditar un cálculo puro; no se exige navegador donde no aporta evidencia. Una aceptación aislada conserva ese alcance y no implica piloto o despliegue. Los fallos nuevos se desglosan antes de trabajar si exceden cinco archivos o una sesión.

## Cobertura y responsables

| Filas | Responsable de ejecución | Evidencia necesaria |
|---|---|---|
| 01.*–17.* | CF-08–24 según `Aceptacion_historica` | Ficha por fila del módulo, evidencia vigente y recorrido real aplicable |
| 05.C1–05.C7 | CF-12 + CF-25–31 | Detección, resolución y recuperación por servicios reales; no INSERT/UPDATE que omiten el negocio |
| Preguntas de mantenimiento | CF-15 (M08 en el mapa) | Responder cada pregunta con el comportamiento y evidencia del módulo |
| 18.F1–F5 y 18.R1–R8 | CF-34 | Fuente concreta, identidades y cuadre corte/mix/settlement/depósito; CF-35 para layout bancario real |
| 19.1–19.2 | CF-05 | Owner/operaciones con sesión independiente y permisos efectivos |
| 19.3–19.4 | CF-06 | Supervisor/gerente limitados a sucursal autorizada |
| 19.5–19.7 | CF-05 y nuevos hijos de separación funcional | Finanzas/compras/RH con capacidades distintas, positivas y negativas |
| 19.8 | CF-07 | Autoservicio propio; compañero inaccesible |
| 20.1–20.2 | CF-37/38/39/41 | Protocolo, carga concurrente 3/8/15, restauración real y unidades/personas reales identificadas |

El inventario conserva el mapeo original de cada fila; esta tabla resume su distribución. Hay 23 agrupaciones de `Modulo`, porque incluye casos, preguntas, fuentes y perfiles además de M01–M17.

## Decisión funcional del usuario

Respuesta explícita del usuario en esta sesión: **«Permisos distintos por función»** para finanzas, compras y RH. ADMIN compartido ya no satisface el contrato de esos perfiles. La aceptación histórica PER-01 de noviembre solo demuestra el comportamiento amplio probado entonces; no acredita este requisito nuevo.

Se añaden hijos CF-05.a–g al plan antes de ejecutar: matriz permitida/denegada; selección persistida y autorización común; recorrido de finanzas; recorrido de compras; recorrido de RH; navegación coherente; cobertura de rutas restantes. No se decide crear nuevos valores de rol ni se migra un enum sin revisar primero la arquitectura. La política y su representación se fijarán en CF-05.a/b con pruebas que impidan degradar a ADMIN por ausencia de perfil.

Como dirección mínima para esa matriz: finanzas debe operar su ámbito financiero, compras su ámbito de abastecimiento y RH su ámbito de personal/nómina; cada función recibe denegación en las acciones exclusivas de las otras. Las facultades transversales específicas se derivan de los requisitos existentes y se documentan; no se acepta todo ADMIN por conveniencia.

## Declaraciones reconciliadas

- Checklist principal: el cierre de Puerta 8 describe acreditación histórica aislada y el validador, no aceptación operativa total. Conteo documental actual: 214 = 86 base + 128 hijos; cifras anteriores permanecen solo en checkpoints históricos fechados.
- Puerta final abierta; 0/239 filas con `Estado_nuevo = Aceptado` en esta línea base. El inventario añade pendientes individuales sin subir estados.
- Runtime operativo: pendiente de diagnóstico CF-03; OPS-03 de noviembre y avance QSR de diciembre se conservan con sus versiones. No atribuir al entorno actual el rol de una captura antigua.
- VAL-02 se descompone en CF-37/38 (protocolo/carga), CF-39 (restore), CF-41 (piloto). El padre no se declara operativamente aceptado por SAVEPOINT.
- CF-09 depende de CF-12: la numeración del plan no define el orden de ejecución. Ejecutar topológicamente y hacer checkpoint cada tres tareas realmente terminadas.

## Verificación

- Generación del CSV a partir de `Import-Csv` y `ConvertFrom-Json` de los dos artefactos fuente; referencias de evidencia verificadas con `Test-Path`.
- Relectura del CSV: **239 filas / 239 IDs únicos / 0 responsables vacíos / 0 brechas vacías / 0 aceptaciones operativas nuevas**.
- `pnpm.cmd exec tsx scripts/validate-faltantes.ts`: exit 0, 239 filas / 86 base / 128 hijos / 214 aceptados / 0 errores documentales.
- `pnpm.cmd test:unit tests/unit/faltantes-traceability.test.ts --maxWorkers=1`: exit 0, **11/11** pruebas, 1 archivo, 527 ms. `git diff --check`: exit 0.
- No se ejecuta un build nuevo por estos cambios de documentación.

Pendientes externos: muestra bancaria, sandbox FiscalAPI, objetivos de carga/RPO/RTO, personas y unidades reales del piloto. No bloquean completar documentación ni ensayos aislados independientes; sí sus aceptaciones respectivas.
