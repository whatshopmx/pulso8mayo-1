# Reglas operativas de Equipos

Fecha: 2026-12-23. Base: plan aprobado por el usuario en esta conversación. Este documento especifica el comportamiento objetivo; su implementación se verifica por tarea.

## Registro

- Crear usa POST y genera identidad nueva. Editar usa PUT sobre el ID autorizado y conserva identidad, catálogo e historial; no genera citas iniciales.
- Fechas opcionales omitidas conservan el valor; null lo elimina. Una fecha del formulario sin cambios conserva el instante guardado. Las fechas nuevas del selector civil usan medianoche UTC, compatible con la visualización civil existente del módulo.
- Precio en API/base: centavos enteros no negativos, dentro del rango integer de PostgreSQL. Formulario: pesos con hasta dos decimales, sin separadores de miles. Vacío en alta significa no capturado; vacío en edición elimina precio.
- El tipo del equipo no cambia desde edición hasta que exista una política explícita de reclasificación y catálogo. El selector se deshabilita al editar.

## Programación y cierre

- Programar crea SCHEDULED; no certifica ejecución. Eliminar el interruptor de ejecución inmediata mientras no exista un flujo distinto.
- Cerrar exige actor autorizado, trabajo realizado y costos coherentes. Mediciones reales pueden ser desconocidas; nunca se rellenan con estimaciones.
- Cierre idéntico repetido conserva resultado, fecha y costos. Un cierre contradictorio o transición prohibida responde conflicto. Actualizar orden, activo y recurrencia en una transacción.
- Recurrencia anclada a fecha programada por defecto. Un cierre antiguo no retrocede el cursor que ya avanzó el generador. La próxima visita del activo es la mínima entre trabajo pendiente y próximas recurrencias activas.
- Una orden pendiente vencida sigue pendiente; se distingue fecha de orden abierta de la próxima ocurrencia aún no generada. Con dos recurrencias no prevalece la última fila procesada.

## Baja y garantías

- Baja conserva historial; impide generar órdenes nuevas, desactiva recurrencias y cancela citas SCHEDULED pendientes con motivo de baja. Si hay trabajo IN_PROGRESS, rechazar baja y pedir resolverlo antes; no cancelar trabajo ejecutándose silenciosamente.
- Alertas de mantenimiento futuro del activo se descartan con motivo de baja; se conserva su rastro. Alertas documentales de garantía conservan su historial y no crean nuevas notificaciones para activos DISPOSED.
- Garantía identificada por registro, con inicio no posterior al fin. Umbral cero significa alertar al vencer; reintentos no duplican alertas.

## Cumplimiento y recomendaciones

- Firmar conformidad respeta rol y estado del flujo existente; cierre, historial y próxima fecha vinculados se confirman juntos. Antes de imponer evidencia adicional obligatoria, evaluar la política ya existente por tipo de OS; no inventar requisitos documentales.
- Mantener umbrales económicos existentes hasta revisión específica. El resultado es recomendación explicable y muestra cobertura de datos. Correctivo resuelto antiguo no se interpreta como tarea actual pendiente por sí solo.

## Autorización y escenarios de aceptación

Servidor controla empresa, sucursal y rol en cada escritura. Mandos autorizados crean/editan; empleado y solo lectura no modifican. Interfaz acompaña esta regla, sin sustituirla.

| Escenario | Resultado objetivo |
|---|---|
| Editar con fecha sin cambios | Mismo ID, conteo e instante. |
| Cerrar tarde una ocurrencia antigua | Historial real y cursor que no retrocede. |
| Dos recurrencias para un activo | Próxima visita mínima consistente. |
| Repetir cierre | No cambia fecha/costo ni duplica historial. |
| Baja con trabajo iniciado | Conflicto y resolución explícita antes de baja. |
| Fallar historial al firmar OS | Cierre revertido; reintento consistente. |

Pendiente de decisión futura, sin bloquear registro: evidencia adicional específica por clase de servicio y nuevos umbrales económicos. No se implementan requisitos nuevos sobre estos puntos sin una decisión explícita.

## Alertas y garantías (T10–T12)

- Las alertas pendientes incluyen ACTIVE y ACKNOWLEDGED. Reconocer no elimina la alerta; resolver exige una descripción. Repetir una acción idéntica conserva actor/fechas; un intento contradictorio no reabre la alerta.
- La proyección de excepciones actualiza el estado del origen. Resolver una alerta no verifica ni cierra su excepción: se conserva la segregación del flujo canónico.
- La garantía es válida durante todo el día civil mostrado de vencimiento. La comparación diaria usa la zona de negocio; el umbral cero avisa ese día. Una garantía futura no genera avisos antes de iniciar.
- El expediente conserva garantías vigentes, futuras, vencidas, anuladas y reclamadas con etiquetas diferenciadas. El alta histórica ya vencida no genera avisos retroactivos. El detector sí atiende registros ACTIVE que vencieron antes de la primera revisión.
- Un Idempotency-Key del formulario se limita a la empresa/equipo. Repetir el mismo registro devuelve la misma garantía; cambiar sus datos con esa clave produce conflicto. La confirmación HTTP debe incluir el registro para cerrar el formulario.
- El detector horario crea una alerta estable por garantía usando la clave primaria existente; los reintentos no la duplican ni reabren las resueltas/descartadas. Respeta la baja del equipo y actualiza un aviso pendiente al pasar a vencida.
- Los avisos de esta entrega se registran dentro del sistema. No se agregan envíos externos. No se aplican migraciones. Alertas históricas sin vínculo identificable a una garantía se concilian aparte en T18; no se eliminan ni se asignan por conjetura.

## Cumplimiento, calendario y tiempos (T13–T15)

- Firma de conformidad, historial normativo y fechas de configuración se confirman en una transacción. Una firma repetida por un rol autorizado devuelve el cierre existente sin volver a firmar ni desplazar fechas. Una configuración de otra empresa/sucursal impide el cierre completo.
- La renovación normativa se ancla al día de negocio de la firma; los meses se ajustan al último día válido. CUSTOM exige entre 1 y 3650 días. Una configuración inactiva conserva historial y no programa siguiente servicio. Una última fecha ya posterior no retrocede. La configuración actual no tiene fin de vigencia; no se agrega uno implícito.
- El calendario consulta el mes civil visible con límites en America/Mexico_City y fin exclusivo al inicio del día siguiente. Un período explícito incluye estados históricos; el contrato legacy `days` conserva pendientes/vencidos. Las referencias de equipo coinciden en empresa y sucursal. Rangos invertidos, incompletos o mayores a 366 días se rechazan.
- Los tiempos se expresan en minutos enteros no negativos. `estimatedDurationMinutes` es una estimación puntual o una copia de la programación al generar la orden. `actualDurationMinutes` registra intervención real; `downtimeMinutes`, indisponibilidad real. Son mediciones independientes: una intervención puede tener indisponibilidad cero.
- Vacío significa sin medición; cero es una medición válida. Los valores antiguos de `durationMinutes` se conservan, pero no se copian a los nuevos campos. El cierre nuevo acepta ese nombre como alias de intervención para compatibilidad, sin admitir valores contradictorios entre alias y campo nuevo. La analítica se ajusta en T16 antes de certificar el hallazgo H8.
- La migración aditiva `0211_equipment_time_measurements.sql` debe aplicarse antes de desplegar este código. Fue verificada en una copia embebida, sin modificar bases remotas. No ejecutar `db:push` para esta entrega. Revertir la aplicación puede conservar las columnas nuevas para no perder mediciones.

## Analítica, paginación y cierre local (T16–T18)

- La analítica suma exclusivamente indisponibilidad registrada. Sin mediciones devuelve desconocido; cero y cobertura parcial se muestran explícitamente. Solo se consideran cierres con fecha válida hasta hoy. Las reincidencias y el umbral combinado de 240 minutos usan el mismo período, por defecto 90 días. Un correctivo antiguo por sí solo no implica reparación actual.
- Los umbrales se conservan y se explican: revisar a partir de costo acumulado del 25% del precio de compra; evaluar reemplazo desde 50%, cuatro fallas recientes o tres con al menos 240 minutos medidos en el período. Son recomendaciones para evaluar junto al estado operativo.
- La pantalla usa `paginated=true`, tamaño 25 y búsqueda/filtros en servidor. El máximo admitido es 100. Sin esa opción, la API conserva el arreglo completo para selectores; no lo trunca silenciosamente. Las estadísticas corresponden al alcance completo, no a la página o búsqueda actual.
- La validación local y la trazabilidad se documentan en [equipment-validacion.md](equipment-validacion.md). El usuario decidió dejar pendiente la certificación con autenticación real, conexiones independientes y esquema desplegado. Esa decisión no declara producción certificada ni resueltos los bloqueos globales.
