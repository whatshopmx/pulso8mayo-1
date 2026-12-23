# Equipos — evidencia de fase 1

## Alcance

Usuario aprobó el plan en esta conversación. T01 concretó las políticas en `docs/equipment-reglas-operativas.md`. T02 corrige edición; T03 corrige importes y validación de entrada. No se ejecutaron T04–T18.

Para conservar incrementos de hasta cinco archivos, se separó la verificación de T02 en T02V: `tests/unit/equipment/equipment-edit-route.test.ts`, `tests/e2e/equipment-edit.spec.ts` y `playwright.equipment.config.ts`. T02 funcional toca formulario, expediente, ruta PUT y tipo de entrada del servicio. T03 toca formulario, rutas POST/PUT, contrato de entrada y prueba unitaria del contrato; las aserciones de ruta adicionales viven en T02V.

## Cambios

- Editar envía PUT al ID autorizado. Alta conserva POST. El selector de tipo se deshabilita en edición porque la API no soporta reclasificar el catálogo.
- Fechas no editadas preservan timestamp. Las fechas vacías y el precio vacío en edición se envían como null; omisión en API conserva valor.
- El formulario preserva precio cero y convierte pesos con dos decimales a centavos sin truncar. Se admite paso de 0.01 en el input numérico.
- API valida fechas civiles/instantes reales, tipo conocido en alta e importe entero no negativo dentro de integer PostgreSQL.
- Se muestran errores anidados de ApiHandler; un rechazo no dispara onSuccess.

## Verificaciones

| Comando | Resultado |
|---|---|
| `pnpm.cmd test:unit tests/unit/equipment lib/services/__tests__/equipment-scope.test.ts` | Exit 0: 9 archivos, 71 pruebas aprobadas. |
| `pnpm.cmd exec playwright test --config playwright.equipment.config.ts` | Exit 0: tres casos aprobados: editar/recargar sin POST, rechazo conserva formulario y alta con centavos. |
| `pnpm.cmd exec playwright test --config playwright.equipment.config.ts --grep 'precio cero'` | Exit 0: caso adicional aprobado, cero preservado y fecha borrada. |
| ESLint sobre formulario, expediente, rutas POST/PUT, contrato de entrada, tests nuevos y configuración Playwright | Exit 0: seis advertencias preexistentes en expediente; cero errores. |
| `git diff --check` limitado a archivos funcionales | Exit 0. |
| `pnpm.cmd run build` | Compilación aprobada; TypeScript agotó heap cercano a 2 GB, salida 134. |
| Build con `NODE_OPTIONS=--max-old-space-size=8192` | Segundo intento falló al descargar Geist/Geist Mono de Google Fonts; salida 1. Tercer intento con red autorizada compiló en 2.8 min y falló en TypeScript, salida 1: `scripts/cierre-carga.ts:248`, string incompatible con el tipo UUID del Set. Ese archivo no se modificó en esta entrega. |

Las primeras ejecuciones del harness de navegador fallaron por JSX virtual y módulos CommonJS sin optimizar; se corrigió el harness. Una aserción sobre el encabezado detrás de un modal se sustituyó por la comprobación del formulario accesible. No fueron cambios para ocultar errores funcionales.

## Límites

El navegador monta página/formulario reales con Vite y respuestas HTTP controladas; no certifica sesión de Next, persistencia contra Postgres ni integraciones externas. Las rutas reales se verifican por separado con mocks del servicio y autorización. T04 y T18 incorporan integración con base aislada. No se modificaron datos ni se ejecutaron migraciones.

Los archivos ajenos al módulo que ya estaban modificados se conservaron. CodeGraph no respondió a la consulta intentada, por lo que se usaron los archivos concretos identificados durante la investigación.

## Estado del checkpoint

T01–T03 implementadas y verificadas con pruebas focalizadas. Checkpoint global abierto por el fallo de TypeScript ajeno a esta entrega y pendiente de revisión de fase. El plan aprobado exige revisión antes de ampliar a fase 2. No se declara build aprobado ni operación integral contra base real.
