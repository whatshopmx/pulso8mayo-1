# RC-09 — Revalidación de permisos funcionales

Fecha: 2026-12-10. Base documental `c6944e09` + árbol compartido. **Parcial: RC-09.a unitario aceptado; RC-09 integrado pendiente de RC-08.** Ninguna aceptación operativa ni fila 19.* se promueve.

## RC-09.a — Contrato y cobertura actuales

Comando nuevo: `pnpm.cmd run test:unit tests/unit/security/functional-profiles-policy.test.ts tests/unit/security/functional-profiles-enforcement.test.ts tests/unit/security/functional-route-coverage.test.ts --maxWorkers=1 --pool=threads`.

Resultado: exit 0, **3 archivos / 17 pruebas**, 2.42 s. Política de FINANZAS/COMPRAS/RH, aplicación de perfil persistido y ratchet del inventario actual pasan sus aserciones. Este resultado es V1; no reemplaza sesiones reales, autorización de cada acción ni recorrido UI/API/DB. El total de rutas de la ficha histórica (127) conserva su fecha y no se usa como umbral universal.

Se reutilizan como antecedentes de integración las fichas CF-05.c/d/e/f/corporativos, CF-06 y CF-07, con las versiones y límites registrados en [estado-cf.md](estado-cf.md). Los cambios locales ajenos en sidebar/layout/finanzas no se incorporan en este incremento ni se dan por verificados por pruebas puras.

## Pendiente integrado

Con RC-08 vigente: sesiones independientes FINANZAS/COMPRAS/RH y OWNER/OPERACIONES, acceso positivo/negativo entre funciones, ruta directa, perfil inválido/ausente según contrato, segregación, propiedad, empresa/sucursal y redacción. Elegir specs concretos del arnés CF y registrar versión/build/schema/limpieza; no confundir el LOGIN dueño del fixture de auth con solución del runtime operativo.

Verificación documental: `git diff --check` dirigido. Sin cambio de código de aplicación; no se repiten tipos/build por esta ficha. La parte integrada continúa pendiente en el checklist.
