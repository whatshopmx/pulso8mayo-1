import { describe, expect, it } from "vitest";
import { resolveDemoScheduleAssignee } from "@/scripts/seed-demo-contract";
import {
  BRANCH_CONDESA,
  BRANCH_POLANCO,
  BRANCH_ROMA,
  USER_ADMIN,
  USER_EMPLEADO_1,
  USER_EMPLEADO_2,
  USER_EMPLEADO_3,
  USER_GERENTE,
  USER_SUPERVISOR,
} from "@/scripts/seed-constants";

describe("SA-14 (AUD-06) — Asignación demo respeta rol y cobertura por sucursal", () => {
  it("asigna schedules EMPLEADO al operador de su propia sucursal", () => {
    expect(resolveDemoScheduleAssignee("EMPLEADO", BRANCH_CONDESA)).toEqual({
      assigneeId: USER_EMPLEADO_1,
      coverageStatus: "DIRECT",
    });
    expect(resolveDemoScheduleAssignee("EMPLEADO", BRANCH_POLANCO)).toEqual({
      assigneeId: USER_EMPLEADO_2,
      coverageStatus: "DIRECT",
    });
    expect(resolveDemoScheduleAssignee("EMPLEADO", BRANCH_ROMA)).toEqual({
      assigneeId: USER_EMPLEADO_3,
      coverageStatus: "DIRECT",
    });
  });

  it("nunca asigna schedules de SUPERVISOR o GERENTE a un EMPLEADO (Pedro/Luisa/etc.)", () => {
    const empIds = new Set([USER_EMPLEADO_1, USER_EMPLEADO_2, USER_EMPLEADO_3]);
    for (const role of ["SUPERVISOR", "GERENTE", "ADMIN"]) {
      for (const branch of [BRANCH_CONDESA, BRANCH_POLANCO, BRANCH_ROMA]) {
        const res = resolveDemoScheduleAssignee(role, branch);
        expect(empIds.has(res.assigneeId ?? "")).toBe(false);
      }
    }

    expect(resolveDemoScheduleAssignee("GERENTE", BRANCH_CONDESA)).toEqual({
      assigneeId: USER_GERENTE,
      coverageStatus: "DIRECT",
    });
    expect(resolveDemoScheduleAssignee("SUPERVISOR", BRANCH_POLANCO)).toEqual({
      assigneeId: USER_SUPERVISOR,
      coverageStatus: "DIRECT",
    });
    expect(resolveDemoScheduleAssignee("GERENTE", BRANCH_POLANCO).coverageStatus).toBe("CORPORATE_RELIEF");
    expect(resolveDemoScheduleAssignee("GERENTE", BRANCH_POLANCO).assigneeId).toBe(USER_ADMIN);
  });

  it("devuelve UNCOVERED explícito cuando no existe candidato para el rol/sucursal", () => {
    const res = resolveDemoScheduleAssignee("AUDITOR_EXTERNO", BRANCH_CONDESA);
    expect(res.assigneeId).toBeNull();
    expect(res.coverageStatus).toBe("UNCOVERED");
  });
});
