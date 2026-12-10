# RC-08.j — Contrato de recomendaciones sin encuestas

Fecha: 2026-12-10. Base 8e4a6a66 + árbol compartido.

El caso sin encuestas devolvía string[] en lugar del objeto general/byRiskLevel/priorityActions que consumen PDF y CSV. Se conserva el aviso SIN_DATOS dentro de general, con todos los niveles y acciones vacíos. El caso con encuestas conserva su comportamiento.

- RED: nueva prueba de servicio, 1 falla/1 pasa: recommendations.general era undefined.
- GREEN: nom035-report + expediente-and-nom-reports, 5/5 (5.25 s). El caso vacío genera PDF real con firma %PDF-; lecturas DB simuladas, sin inventar evaluaciones. El segundo caso conserva el contrato con una encuesta sintética.
- ESLint: exit 0, 20 warnings preexistentes del servicio, cero errores. No certifica interpretación normativa, cálculo de riesgo, ni la presentación de promedios cero sin encuestas; esos comportamientos no se modifican aquí. Tipos/build y smoke global pendientes.
