# RC-08.f1 — WhatsApp respeta el veredicto y la revisión manual

Fecha: 2026-12-10. Base `67c42aa1` + árbol compartido. Incremento limitado a EvidenceProcessor y su prueba. No mensajes reales, proveedor AI remoto ni escrituras operativas.

El consumidor leía `result.passed/details/reason`, que no pertenecen a VerificationResult, y llamaba al método privado checkProgress. El contrato real es success/aiResult/requiresManualReview y la entrada pública existente es recalculateProgress.

La prueba anterior buscaba texto y exigía la llamada privada. Se reemplaza por cuatro escenarios a través de processEvidence con VerificationEngine y política de veredicto **reales**; solo proveedor AI, descarga/storage, DB y frontera de recálculo son dobles. Verifica el estado escrito y el mensaje, no acredita R2/DB/Next integrados.

- RED inicial: 3/3 fallan; el procesamiento termina sin éxito al intentar invocar el método privado inexistente en el contrato público del doble. La adaptación defectuosa tampoco conserva confianza/veredicto.
- Una primera corrección dejó un caso rojo: confianza alta no elimina la revisión manual cuando autoApprove no está habilitado. Se preserva la política autoritativa; no se cambia el motor para satisfacer la expectativa de autoaprobar todo éxito.
- Corrección final: leer success y aiResult normalizados; completar solo si no requiere revisión. Consumir config.verificationRule del paso (como el motor Web), sin habilitar autoApprove por defecto; persistir requiresManualReview y decir «Pendiente de revisión» cuando corresponda. Cierre mediante recalculateProgress público.
- GREEN: `pnpm.cmd run test:unit tests/unit/whatsapp/evidence-processor.test.ts tests/unit/workflows/verification-verdict.test.ts --maxWorkers=1 --pool=threads`: exit 0, **2 archivos/28 casos**, 3.61 s. Cuatro nuevos: aprobado explícito 0.97, passed crudo true pero confianza 0.2 pendiente, proveedor fallido pendiente y 0.97 con revisión manual pendiente.
- ESLint dirigido exit 0, 0 errores/1 warning previo (whatsappClient sin uso); diff sin whitespace. La matriz de tipos/build se retoma tras los otros bloqueos RC-08; no se declara integración completa por estos tests.

RC-08.f2 conserva por separado el consumidor del dashboard y el evento de notificación válido. La aceptación real de proveedor AI/objeto durable sigue en sus filas/puertas originales.
