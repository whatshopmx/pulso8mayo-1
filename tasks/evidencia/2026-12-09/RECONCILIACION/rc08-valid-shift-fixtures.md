# RC-08.m4b — Muestras válidas para pruebas de turnos

Fecha: 2026-12-11. Base 63d87099 + árbol compartido. Dos archivos de pruebas; sin cambios a reglas, umbrales ni excepciones del producto.

Cuatro fallos provenían de muestras que, además de la condición que pretendían probar, excedían el límite nocturno/mixto ya aplicado por shift-rules. Los casos positivos de cruce de medianoche ahora usan 23:00–06:00. Las muestras que prueban exclusión de un turno cancelado o aislamiento del marcador SHIFT_OVERLAP usan 14:00–21:00, manteniendo la hora de solapamiento con el previo 07:00–15:00.

No se elimina la comprobación de límites: los casos de jornada larga, semana, excepciones y segregación del lote permanecen. GREEN: business-validation + template-apply, **52/52, exit 0**, 9.27 s; ESLint exit 0. Resueltos focalmente 83 de los 85 fallos originales. Catálogo operativo, seed y suite global posterior siguen pendientes.
