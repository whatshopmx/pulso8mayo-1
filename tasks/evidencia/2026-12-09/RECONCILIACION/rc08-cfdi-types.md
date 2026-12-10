# RC-08.k — Tipos estrechos después del rechazo CFDI

Fecha: 2026-12-10. Base `14821434` + árbol compartido. Cambio de una declaración; ninguna regla fiscal nueva.

El control de tipos anterior registró cuatro errores de string frente a uniones de código/factor en readTax y retenciones. Las guardas ya rechazan valores no soportados mediante reject, pero TypeScript no estrecha la variable a partir de una llamada a una constante de función inferida solo por su retorno never. Se usa declaración de función con retorno never, manteniendo exactamente el mismo throw ApiError.badRequest.

No se amplían las uniones ni se fuerza un cast. Las reglas de namespaces, valores, tasa/cuota/exención, centavos, cuadre y retenciones permanecen iguales.

Verificación: `pnpm.cmd run test:unit tests/unit/finance/operating-cfdi-parser.test.ts tests/unit/finance/operating-cfdi-preview.test.ts --maxWorkers=1 --pool=threads`: exit 0, **2 archivos/71 pruebas**, 9.57 s. `pnpm.cmd exec eslint lib/services/operating-cfdi-parser.ts`: exit 0, sin errores/warnings. Diff dirigido sin whitespace. Los diagnósticos previos son el RED de tipos; no se fabrica un RED funcional para un cambio sin semántica nueva. Tipos/build globales se comprueban tras completar h/i/j.
