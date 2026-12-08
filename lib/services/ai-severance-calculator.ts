/**
 * Simulación de indemnización y prima de antigüedad.
 * La prima adicional por sustitución IA se identifica como proyección, no ley vigente.
 */

export type TerminationType =
  | 'UNJUSTIFIED_DISMISSAL'
  | 'VOLUNTARY_RESIGNATION'
  | 'JUSTIFIED_DISMISSAL';

export interface SeveranceCalculationInput {
  dailyIntegratedSalaryMXN: number; // Salario Diario Integrado (SDI)
  /**
   * Task 12: salario diario de REGISTRO (lo timbrado), cuando exista gap sub-
   * registro. Opcional — se utiliza únicamente para declarar la fuente de la
   * cifra y el tamaño del gap demandable (J. 1a./J. 24/2023, prescripción 1 año
   * art. 516 LFT); el cálculo corre sobre el salario real recibido.
   */
  registeredSalaryMXN?: number | null;
  tenureYears: number;
  isAiReplacement: boolean; // True if termination is caused by AI substitution
  /** Tipo de baja: despido injustificado (default), renuncia voluntaria o despido justificado. */
  terminationType?: TerminationType;
  unpaidVacationDays?: number;
  proportionalAguinaldoDays?: number;
  /** Importe resuelto ANTES del cálculo puro; no admite un default por año. */
  minimumWageMxn: number;
  /** UMA diaria para exención Art. 93 Frac. XIII LISR (default 2026: $113.14). */
  umaDailyMxn?: number;
}

export interface SeveranceCalculationResult {
  dailyIntegratedSalaryMXN: number;
  tenureYears: number;
  terminationType: TerminationType;
  constitutionalIndemnityMXN: number; // 3 months (90 days) on unjustified dismissal only
  aiReplacementPremiumMXN: number; // 2 months (60 days) additional for AI replacement
  seniorityPremiumMXN: number; // Prima de antigüedad (12 days/yr capped at 2x SM; >=15y on resignation)
  unpaidVacationMXN: number;
  vacationPremiumMXN: number;
  proportionalAguinaldoMXN: number;
  separationExemptMXN: number;
  isrWithheldMXN: number;
  netSeveranceMXN: number;
  totalSeveranceMXN: number;
  breakdown: {
    baseMonthsIndemnity: number; // 0, 3 or 5 months
    isAiReplacement: boolean;
    legalNote: string;
    /** Estatus legal de la prima IA (catálogo reformas; NO es ley aún). */
    aiReplacementPremiumStatus: string;
    /** Salario mínimo usado para el tope de la prima de antigüedad. */
    minimumWageUsed: number;
    /** Task 12: salario de registro declarado cuando es MENOR al real usado; NULL = sin gap o sin dato. */
    registeredSalaryDeclared: number | null;
  };
}

import { getReformStatus } from '@/lib/company/labor-reform-status-catalog';
import { calculateSeniorityPremiumCents, resolveSeveranceMinimumWage, type MinimumWageZone } from './severance-minimum-wage';

export class AISeveranceCalculator {
  static minimumWageForDate(effectiveDate: string, zone: MinimumWageZone): number {
    return resolveSeveranceMinimumWage(effectiveDate, zone).dailyCents / 100;
  }

  /** Orquestación de la simulación: fecha/zona se resuelven antes del cálculo puro. */
  static calculateSeveranceForDate(input: Omit<SeveranceCalculationInput, 'minimumWageMxn'> & {
    effectiveDate: string; wageZone: MinimumWageZone;
  }) {
    const minimumWageRule = resolveSeveranceMinimumWage(input.effectiveDate, input.wageZone);
    return { ...this.calculateSeverance({ ...input, minimumWageMxn: minimumWageRule.dailyCents / 100 }), minimumWageRule };
  }

  /**
   * Cálculo puro con mínimo resuelto; la prima IA opcional conserva su estatus de proyección.
   */
  static calculateSeverance(input: SeveranceCalculationInput): SeveranceCalculationResult {
    const sdi = input.dailyIntegratedSalaryMXN;
    const years = input.tenureYears;
    const minimumWage = input.minimumWageMxn;
    const terminationType: TerminationType = input.terminationType ?? 'UNJUSTIFIED_DISMISSAL';
    const umaDaily = input.umaDailyMxn ?? 113.14;

    if (!Number.isFinite(sdi) || sdi <= 0 || !Number.isFinite(minimumWage) || minimumWage <= 0) {
      throw new Error('El finiquito requiere salario diario y mínimo vigente válidos.');
    }
    const salaryCents = Math.round(sdi * 100);

    // 1. Indemnización Constitucional (3 meses = 90 días): solo en despido injustificado
    const isUnjustified = terminationType === 'UNJUSTIFIED_DISMISSAL';
    const constitutionalIndemnityCents = isUnjustified ? salaryCents * 90 : 0;

    // 2. Prima por Sustitución de IA (proyección, solo aplica en despido)
    const aiReplacementPremiumCents = isUnjustified && input.isAiReplacement ? salaryCents * 60 : 0;

    // 3. Prima de Antigüedad (Art. 162-III LFT): en renuncia voluntaria solo aplica con >= 15 años
    const qualifiesForSeniority =
      terminationType !== 'VOLUNTARY_RESIGNATION' || years >= 15;
    const seniorityCents = qualifiesForSeniority
      ? calculateSeniorityPremiumCents(salaryCents, years, Math.round(minimumWage * 100))
      : 0;

    // 4. Partes proporcionales (vacaciones no pagadas, prima vacacional 25% Art. 80 LFT y aguinaldo proporcional)
    const unpaidVacDays = Math.max(0, input.unpaidVacationDays ?? 0);
    const propAguinaldoDays = Math.max(0, input.proportionalAguinaldoDays ?? 0);
    const unpaidVacationCents = Math.round(salaryCents * unpaidVacDays);
    const vacationPremiumCents = Math.round(unpaidVacationCents * 0.25);
    const proportionalAguinaldoCents = Math.round(salaryCents * propAguinaldoDays);

    // 5. Total bruto
    const totalSeveranceCents =
      constitutionalIndemnityCents +
      aiReplacementPremiumCents +
      seniorityCents +
      unpaidVacationCents +
      vacationPremiumCents +
      proportionalAguinaldoCents;
    if (!Number.isSafeInteger(totalSeveranceCents)) throw new Error('El importe del finiquito excede el límite de cálculo.');

    // 6. ISR Art. 95 LISR sobre pagos por separación (exención Art. 93 Frac. XIII: 90 UMAs por año; fracción >6 meses = año completo)
    const separationGrossCents =
      constitutionalIndemnityCents + aiReplacementPremiumCents + seniorityCents;
    const serviceYearsForExemption =
      years <= 0 ? 0 : Math.floor(years) + (years - Math.floor(years) > 0.5 ? 1 : 0);
    const exemptCapCents = Math.round(90 * umaDaily * 100 * Math.max(1, serviceYearsForExemption));
    const separationExemptCents = Math.min(separationGrossCents, exemptCapCents);
    const taxableSeparationCents = Math.max(0, separationGrossCents - separationExemptCents);

    // Tasa efectiva Art. 95 LISR basada en último sueldo mensual ordinario (USMO = SDI * 30)
    const usmoMxn = sdi * 30;
    const effectiveRate = estimateMonthlyIsrRate(usmoMxn);
    const isrWithheldCents = Math.round(taxableSeparationCents * effectiveRate);
    const netSeveranceCents = Math.max(0, totalSeveranceCents - isrWithheldCents);

    // Estatus legal de la prima IA: NO es ley (iniciativa Morena jul-2026).
    const primaIA = getReformStatus('PRIMA_SUSTITUCION_IA');
    const baseMonths = !isUnjustified ? 0 : input.isAiReplacement ? 5 : 3;
    const legalNote =
      terminationType === 'VOLUNTARY_RESIGNATION'
        ? years >= 15
          ? 'Finiquito por renuncia voluntaria con >=15 años: partes proporcionales + prima de antigüedad (Art. 162-III LFT).'
          : 'Finiquito por renuncia voluntaria (<15 años): partes proporcionales de vacaciones, prima vacacional y aguinaldo; sin indemnización ni prima de antigüedad (Art. 162-III LFT).'
        : terminationType === 'JUSTIFIED_DISMISSAL'
          ? 'Despido justificado (Art. 47 LFT): partes proporcionales + prima de antigüedad; sin indemnización constitucional.'
          : input.isAiReplacement
            ? 'Proyección: 3 meses constitucionales + 2 meses por sustitución por Inteligencia Artificial (propuesta en iniciativa congresional, NO vigente; total previsto hasta 5 meses). El finiquito legal en vigor es 3 meses + prima de antigüedad (Art. 50 LFT vigente).'
            : 'Indemnización constitucional de 3 meses y prima de antigüedad (Art. 50 LFT vigente).';

    return {
      dailyIntegratedSalaryMXN: sdi,
      tenureYears: years,
      terminationType,
      constitutionalIndemnityMXN: constitutionalIndemnityCents / 100,
      aiReplacementPremiumMXN: aiReplacementPremiumCents / 100,
      seniorityPremiumMXN: seniorityCents / 100,
      unpaidVacationMXN: unpaidVacationCents / 100,
      vacationPremiumMXN: vacationPremiumCents / 100,
      proportionalAguinaldoMXN: proportionalAguinaldoCents / 100,
      separationExemptMXN: separationExemptCents / 100,
      isrWithheldMXN: isrWithheldCents / 100,
      netSeveranceMXN: netSeveranceCents / 100,
      totalSeveranceMXN: totalSeveranceCents / 100,
      breakdown: {
        baseMonthsIndemnity: baseMonths,
        isAiReplacement: input.isAiReplacement,
        legalNote,
        /** Estatuto del calendario de reformas: la prima IA NO es ley. */aiReplacementPremiumStatus: primaIA?.status ?? 'PENDING_INITIATIVE',
        minimumWageUsed: minimumWage,
        // Task 12: gap sub-registro declarado lado a lado (sin ocultamiento).
        registeredSalaryDeclared:
          input.registeredSalaryMXN != null && input.registeredSalaryMXN < sdi
            ? input.registeredSalaryMXN
            : null,
      },
    };
  }
}

/** Tasa efectiva mensual aproximada (Anexo 8 RMF 2026) para retención ISR Art. 95 LISR. */
function estimateMonthlyIsrRate(usmoMxn: number): number {
  if (usmoMxn <= 0) return 0;
  const brackets: Array<[number, number, number]> = [
    [0.01, 0, 0.0192],
    [746.05, 14.32, 0.064],
    [6332.06, 371.83, 0.1088],
    [11128.02, 893.63, 0.16],
    [12935.83, 1182.88, 0.1792],
    [15487.72, 1640.18, 0.2136],
    [31236.5, 5004.12, 0.2352],
    [49233.01, 9236.89, 0.3],
    [93993.91, 22665.17, 0.32],
    [125325.21, 32691.18, 0.34],
    [375975.62, 117912.32, 0.35],
  ];
  let matched = brackets[0];
  for (const b of brackets) {
    if (usmoMxn >= b[0]) matched = b;
  }
  const [lowerLimit, fixedFee, marginalRate] = matched;
  const monthlyTax = fixedFee + (usmoMxn - lowerLimit) * marginalRate;
  return Math.max(0, Math.min(0.35, monthlyTax / usmoMxn));
}
