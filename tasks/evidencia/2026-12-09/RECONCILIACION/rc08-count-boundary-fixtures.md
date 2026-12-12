# RC-08.m3h — Fronteras vigentes de conteo

Fecha: 2026-12-11. Base d71e34af + árbol compartido. Sólo tres fixtures.

RED heredado: ocho fallos. Creación/captura previa simulaban getActiveCountForBranch, pero el servicio ahora usa findOverlappingActiveCount para el alcance área/categoría; se simula su respuesta sin solapamiento. La ruta de consulta/revisión usa withCompanyContext y su doble carecía de transaction/execute; se ejecuta el callback sobre el mismo ejecutor simulado. No se cambia la política de conteo ni sus aserciones.

GREEN: stock-count-create + stock-count-prefill + stock-count-route, **9/9, exit 0**, 8.73 s; ESLint dirigido exit 0. Conserva filas congeladas, rechazo de captura ajena antes de escribir, alcance, distinción de workflow ordinario, acceso del revisor, versión/huella y servicio de ejecución validado. No acredita RLS ni solapamientos SQL reales, al ser fronteras simuladas.

Resueltos focalmente 65 de los 85 fallos originales. Quedan 20 y la suite completa posterior.
