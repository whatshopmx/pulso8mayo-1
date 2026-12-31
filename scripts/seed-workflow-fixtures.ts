import type { WorkflowStep } from "@/lib/types/workflow";
import { BRANCH_CONDESA, BRANCH_POLANCO, BRANCH_ROMA, USER_ADMIN, USER_GERENTE, USER_SUPERVISOR } from "./seed-constants";

export interface SeedStepFixtureContext {
  businessDate: string;
  timeHHMM: string;
  instIdx: number;
  stepIdx: number;
  branchId: string;
  adverse?: boolean;
}

export interface SeedStepFixtureResult {
  value: unknown;
  evidenceUrl: string | null;
  aiAnalysis: {
    score: number;
    passed: boolean;
    confidence: number;
    notes: string;
  } | null;
  comment: string | null;
}

const DEMO_EVIDENCE_COUNT = 8;

export function demoEvidenceAsset(seed: number): string {
  const index = (Math.abs(seed) % DEMO_EVIDENCE_COUNT) + 1;
  return `/demo-evidence/evidencia-${String(index).padStart(2, "0")}.png`;
}

function stepLabel(step: WorkflowStep): string {
  const s = step as unknown as { title?: string; label?: string; id?: string };
  return `${s.title ?? ""} ${s.label ?? ""} ${s.id ?? ""}`.toLowerCase();
}

function contextualTextValue(label: string, ctx: SeedStepFixtureContext): string {
  if (/fumig|plaga|empresa|compa[ñn][ií]a/.test(label)) {
    return "Control Integral de Plagas CDMX S.A. de C.V.";
  }
  if (/proveedor|distribuidor/.test(label)) {
    return "Distribuidora Alimentaria del Valle S.A.";
  }
  if (/t[eé]cnico|responsable|supervisor|inspector|nombre/.test(label)) {
    return "Ing. Roberto Méndez Salgado";
  }
  if (/folio|certificado|licencia|lote|factura/.test(label)) {
    return `FOL-${ctx.businessDate.replace(/-/g, "")}-${String((ctx.instIdx % 90) + 10)}`;
  }
  if (/producto|qu[ií]mico|ingrediente|equipo/.test(label)) {
    return "Cipermetrina grado alimenticio (registro COFEPRIS vigente)";
  }
  if (/area|[áa]rea|ubicaci[óo]n|zona/.test(label)) {
    return "Cocina caliente, cámara fría y almacén seco";
  }
  if (/hora/.test(label)) {
    return ctx.timeHHMM;
  }
  if (/fecha/.test(label)) {
    return ctx.businessDate;
  }
  if (ctx.adverse) {
    return "Se detectó desviación menor; se notificó al encargado de turno para seguimiento.";
  }
  return "Verificación operativa completada dentro de los estándares NOM-251.";
}

function contextualNumberValue(step: WorkflowStep, label: string, adverse?: boolean): string {
  const min = typeof step.validation?.min === "number" ? step.validation.min : undefined;
  const max = typeof step.validation?.max === "number" ? step.validation.max : undefined;

  if (/temp|c[áa]mara|refriger|congel|fr[ií]o/.test(label)) {
    if (/congel/.test(label)) return adverse ? "-12.5" : "-18.4";
    return adverse ? "6.4" : "3.2";
  }
  if (min !== undefined && max !== undefined) {
    const mid = Math.round(((min + max) / 2) * 10) / 10;
    return String(mid);
  }
  if (min !== undefined) return String(Math.max(min, 1));
  if (max !== undefined) return String(Math.min(max, 5));
  return "4";
}

/**
 * Genera respuestas válidas y semánticamente coherentes para cada paso de
 * workflow del seed demo (SA-13 / AUD-05), sin placeholders `"OK"` ni dominios
 * rotos.
 */
export function buildSeedStepResponse(
  step: WorkflowStep,
  ctx: SeedStepFixtureContext,
): SeedStepFixtureResult {
  const label = stepLabel(step);
  const type = String(step.type || "TEXT").toUpperCase();
  let value: unknown = null;
  let evidenceUrl: string | null = null;

  switch (type) {
    case "PHOTO":
    case "IMAGE":
    case "FILE":
      value = demoEvidenceAsset(ctx.instIdx * 7 + ctx.stepIdx);
      evidenceUrl = String(value);
      break;
    case "SIGNATURE":
      value = demoEvidenceAsset(ctx.instIdx + 7);
      evidenceUrl = String(value);
      break;
    case "TIME":
      value = ctx.timeHHMM;
      break;
    case "DATE":
      value = ctx.businessDate;
      break;
    case "DATETIME":
      value = `${ctx.businessDate}T${ctx.timeHHMM}:00-06:00`;
      break;
    case "NUMBER":
    case "TEMPERATURE":
    case "NUMERIC":
      value = contextualNumberValue(step, label, ctx.adverse);
      break;
    case "RATING":
      value = ctx.adverse ? "3" : "5";
      break;
    case "SELECT":
    case "RADIO": {
      const opts = Array.isArray(step.options) ? step.options : [];
      value = opts[0] ?? "Conforme";
      break;
    }
    case "YESNO":
    case "BOOLEAN":
      value = ctx.adverse ? "no" : "yes";
      break;
    case "CHECKBOX":
    case "MULTISELECT": {
      const opts = Array.isArray(step.options) ? step.options : [];
      value = opts.length > 0 ? opts.slice(0, Math.min(2, opts.length)) : ["Verificado"];
      break;
    }
    case "TEXT":
    case "TEXTAREA":
    default:
      value = contextualTextValue(label, ctx);
      break;
  }

  let aiAnalysis: SeedStepFixtureResult["aiAnalysis"] = null;
  if (step.aiVerification?.enabled) {
    const aiScore = ctx.adverse ? 68 : 92 + ((ctx.instIdx + ctx.stepIdx) % 8);
    const passed = aiScore >= 85;
    aiAnalysis = {
      score: aiScore,
      passed,
      confidence: aiScore / 100,
      notes: passed
        ? "Evidencia conforme a criterios operativos NOM-251."
        : "Desviación detectada en evidencia; requiere revisión de gerencia.",
    };
  }

  const comment = aiAnalysis && !aiAnalysis.passed
    ? "Desviación registrada en sitio; se notificó al responsable de turno para corrección."
    : null;

  return { value, evidenceUrl, aiAnalysis, comment };
}

export interface SeedReviewOutcome {
  score: number;
  reviewStatus: "APPROVED" | "PENDING_REVIEW";
  reviewedBy: string | null;
  reviewedAt: Date | null;
  reviewComment: string | null;
}

/**
 * Mantiene coherencia entre puntuación, hallazgos IA y estado de revisión por
 * sucursal (SA-13 / SA-11):
 * - Condesa (`condesa-healthy`): sin hallazgos adversos, aprobada con score alto.
 * - Polanco (`polanco-review`): si hubo hallazgo adverso, queda `PENDING_REVIEW`.
 * - Roma (`roma-corrected`): si hubo hallazgo adverso, se cierra `APPROVED` con
 *   justificación auditable explícita (`reviewComment`).
 */
export function buildSeedReviewOutcome(params: {
  branchId: string;
  hasAdverseFinding: boolean;
  completedAt: Date;
  instIdx: number;
}): SeedReviewOutcome {
  const { branchId, hasAdverseFinding, completedAt, instIdx } = params;

  if (hasAdverseFinding) {
    if (branchId === BRANCH_POLANCO) {
      return {
        score: 72,
        reviewStatus: "PENDING_REVIEW",
        reviewedBy: null,
        reviewedAt: null,
        reviewComment: null,
      };
    }
    if (branchId === BRANCH_ROMA) {
      return {
        score: 82,
        reviewStatus: "APPROVED",
        reviewedBy: USER_ADMIN,
        reviewedAt: completedAt,
        reviewComment: "Desviación verificada y corregida en turno; evidencia de seguimiento validada.",
      };
    }
    return {
      score: 78,
      reviewStatus: "PENDING_REVIEW",
      reviewedBy: null,
      reviewedAt: null,
      reviewComment: null,
    };
  }

  const approved = branchId === BRANCH_CONDESA || instIdx % 2 === 0;
  const reviewer = branchId === BRANCH_CONDESA ? USER_GERENTE : branchId === BRANCH_POLANCO ? USER_SUPERVISOR : USER_ADMIN;
  return {
    score: 92 + (instIdx % 9),
    reviewStatus: approved ? "APPROVED" : "PENDING_REVIEW",
    reviewedBy: approved ? reviewer : null,
    reviewedAt: approved ? completedAt : null,
    reviewComment: approved ? "Ejecución conforme a estándar operativo." : null,
  };
}
