"use client";

import { useState, useCallback, useMemo, useRef, useEffect } from "react";
import { Shift, LFTViolation, ValidationResult } from "@/lib/types/shifts";
import { validateShift as validateShiftAction, validateShifts as validateShiftsAction } from "@/app/actions/shifts";

export interface ValidationState {
  errors: LFTViolation[];
  warnings: LFTViolation[];
  isValidating: boolean;
  isValid: boolean;
  status: "idle" | "validating" | "validated" | "error";
  error: string | null;
  scopeKey: string | null;
}

export interface UseShiftValidationReturn {
  validationState: ValidationState;
  validateShift: (shift: Shift, existingShifts?: Shift[]) => Promise<ValidationResult>;
  validateShifts: (shifts: Shift[]) => Promise<ValidationResult>;
  clearValidation: () => void;
  conflictSummary: {
    hasConflicts: boolean;
    errorCount: number;
    warningCount: number;
    total: number;
  };
}

export function useShiftValidation(): UseShiftValidationReturn {
  const [validationState, setValidationState] = useState<ValidationState>({
    errors: [],
    warnings: [],
    isValidating: false,
    isValid: false,
    status: "idle",
    error: null,
    scopeKey: null,
  });
  const latestRequest = useRef(0);
  useEffect(() => () => { latestRequest.current++; }, []);

  const runValidation = useCallback(async (
    scopeKey: string,
    action: () => Promise<ValidationResult>
  ): Promise<ValidationResult> => {
    const request = ++latestRequest.current;
    setValidationState({ errors: [], warnings: [], isValidating: true, isValid: false, status: "validating", error: null, scopeKey });
    try {
      const result = await action();
      if (request === latestRequest.current) {
        setValidationState({ ...result, isValidating: false, status: "validated", error: null, scopeKey });
      }
      return result;
    } catch (error) {
      if (request === latestRequest.current) {
        setValidationState({ errors: [], warnings: [], isValidating: false, isValid: false, status: "error", error: "No pudimos verificar los conflictos. Reintenta la validación antes de publicar.", scopeKey });
      }
      throw error;
    }
  }, []);

  const validateShift = useCallback(
    async (shift: Shift, existingShifts: Shift[] = []): Promise<ValidationResult> => {
      return runValidation(JSON.stringify([shift, ...existingShifts]), () => validateShiftAction(shift, existingShifts));
    },
    [runValidation]
  );

  const validateShifts = useCallback(async (shifts: Shift[]): Promise<ValidationResult> => {
    return runValidation(JSON.stringify(shifts), () => validateShiftsAction(shifts));
  }, [runValidation]);

  // Devolver `prev` cuando ya está limpio es un bailout de React: sin esto, un
  // efecto que limpia al no haber turnos provoca un render por vuelta.
  const clearValidation = useCallback(() => {
    latestRequest.current++;
    setValidationState((prev) =>
      prev.status === "idle"
        ? prev
        : { errors: [], warnings: [], isValidating: false, isValid: false, status: "idle", error: null, scopeKey: null }
    );
  }, []);

  const conflictSummary = useMemo(() => {
    const errorCount = validationState.errors.length;
    const warningCount = validationState.warnings.length;
    const total = errorCount + warningCount;

    return {
      hasConflicts: total > 0,
      errorCount,
      warningCount,
      total,
    };
  }, [validationState.errors, validationState.warnings]);

  return {
    validationState,
    validateShift,
    validateShifts,
    clearValidation,
    conflictSummary,
  };
}
