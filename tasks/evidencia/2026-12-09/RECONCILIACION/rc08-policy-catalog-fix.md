# RC-08.m4d — Catálogo honesto sobre efectos parciales

Fecha: 2026-12-11. Base cae146a8 + árbol compartido.

RED heredado: el catálogo declaraba purchasingStructure y foodProduction sin consumidor. El detector encontró inventory-navigation y SuggestedOrderService.calculateConsolidated. La navegación adapta nombres/distintivos; los sugeridos publican consolidatedEnabled según el modelo. Ninguno de esos hechos resuelve quién puede comprar ni qué cocina abastece a cada sucursal.

Se reclasifican las dos dimensiones como pendientes y se describen esos efectos parciales. Se conservan las decisiones abiertas de compras/abastecimiento, las verificaciones de empresa, los permisos y las reglas operativas existentes. La etiqueta «Definición pendiente» evita anunciar ausencia total de efecto. No se promueven las dimensiones a política plenamente aplicada ni se excluyen consumidores del detector para ocultar el fallo.

El catálogo queda con ocho aplicadas, tres descriptivas y dos pendientes; las cinco dimensiones con decisiones abiertas siguen registradas. El test conserva la detección de cualquier consumidor nuevo de las tres descriptivas y comprueba ahora dos casos reales de clasificación pendiente.

GREEN focal: operating-policy-catalog + inventory-navigation + consolidated-orders, **30/30, exit 0**, 8.39 s; ESLint dirigido y diff exit 0. Las 85 fallas originales están resueltas focalmente. Tipos/build/suite completa/smoke del árbol actualizado se registrarán en RC-08.m4e antes de cerrar RC-08.
