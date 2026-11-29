import { test, expect } from "@playwright/test";
import { startPuertas67BrowserServer } from "../support/puertas67-browser-server";

test.use({ storageState: { cookies: [], origins: [] } });

let harness: Awaited<ReturnType<typeof startPuertas67BrowserServer>>;

test.beforeAll(async () => {
  harness = await startPuertas67BrowserServer();
});

test.afterAll(async () => {
  await harness?.server.close();
});

test.describe("Puertas 6 y 7 — Verificación E2E en Chromium de los 11 paneles UI", () => {
  test("Bloque Finanzas (5 paneles): centros de costo, P&L congelado, indicadores, solicitudes de pago e importaciones multicanal", async ({
    page,
  }) => {
    const paymentRequests: Array<Record<string, unknown>> = [];
    const channelBatches: Array<Record<string, unknown>> = [];

    await page.route("**/api/finance/pnl/cost-centers*", (route) =>
      route.fulfill({
        json: {
          success: true,
          data: {
            branches: [
              {
                branchId: "20000000-0000-4000-8000-000000000001",
                branchName: "Sucursal Condesa",
                prorationApplied: false,
                reconcilesWithBranch: true,
                discrepancyCents: 0,
                attributedOperatingExpensesCents: 150000,
                attributedPettyCashCents: 25000,
                costCenters: [
                  {
                    costCenterId: "cc-1",
                    code: "COC",
                    name: "Cocina",
                    isUnassigned: false,
                    operatingExpensesCents: 120000,
                    pettyCashCents: 25000,
                    totalAttributedCents: 145000,
                    expenseCount: 3,
                    pettyCashCount: 1,
                  },
                ],
                unassigned: {
                  costCenterId: null,
                  code: "UNASSIGNED",
                  name: "Sin imputar",
                  isUnassigned: true,
                  operatingExpensesCents: 30000,
                  pettyCashCents: 0,
                  totalAttributedCents: 30000,
                  expenseCount: 1,
                  pettyCashCount: 0,
                },
              },
            ],
          },
        },
      }),
    );

    await page.route("**/api/finance/pnl/frozen*", (route) =>
      route.fulfill({
        json: {
          success: true,
          data: {
            frozen: {
              version: 2,
              state: "CLOSED",
              provisionality: "FINAL",
              payload: {
                year: 2026,
                month: 11,
                frozenAt: "2026-11-28T20:00:00.000Z",
                laborConsistentWithApprovedPayroll: true,
                branches: [
                  {
                    branchId: "20000000-0000-4000-8000-000000000001",
                    branchName: "Sucursal Condesa",
                    salesCents: 1000000,
                    foodCostCents: 300000,
                    wasteCents: 15000,
                    laborCostCents: 250000,
                    laborSource: "APPROVED_PAYROLL_SNAPSHOT",
                    operatingExpensesCents: 120000,
                    commissionsCents: 40000,
                    operatingProfitCents: 275000,
                    weakestSource: "MEASURED",
                  },
                ],
              },
            },
          },
        },
      }),
    );

    await page.route("**/api/finance/indicators", (route) =>
      route.fulfill({
        json: {
          success: true,
          data: {
            ticket: {
              code: "TICKET",
              formula: "netSalesCents / orderCount",
              base: "Venta neta / órdenes",
              unit: "MXN_CENTS_PER_ORDER",
              provenance: "MANUAL_SIMULATION",
              coveragePercent: 100,
              status: "COMPUTED",
              value: 25000,
              limits: [],
            },
            primeCost: {
              code: "PRIME_COST",
              formula: "(food + waste + labor) / netSales",
              base: "Costo primo",
              unit: "PERCENT",
              provenance: "MANUAL_SIMULATION",
              coveragePercent: 100,
              status: "COMPUTED",
              value: 58,
              limits: [],
            },
            contribution: {
              code: "CONTRIBUTION",
              formula: "netSales - variable - commissions",
              base: "Contribución",
              unit: "MXN_CENTS",
              provenance: "MANUAL_SIMULATION",
              coveragePercent: 100,
              status: "COMPUTED",
              value: 6350000,
              limits: [],
            },
            unitEconomics: {
              code: "UNIT_ECONOMICS",
              formula: "contribution / orderCount",
              base: "Por orden",
              unit: "MXN_CENTS_PER_ORDER",
              provenance: "MANUAL_SIMULATION",
              coveragePercent: 100,
              status: "COMPUTED",
              value: 15875,
              limits: [],
            },
          },
        },
      }),
    );

    await page.route("**/api/finance/payment-requests*", async (route) => {
      if (route.request().method() === "GET") {
        return route.fulfill({ json: { success: true, data: { requests: paymentRequests } } });
      }
      const body = route.request().postDataJSON();
      if (body.action === "CREATE") {
        const created = {
          id: "40000000-0000-4000-8000-000000000001",
          obligationType: body.obligationType,
          obligationId: body.obligationId,
          description: body.description,
          currency: "MXN",
          totalAmountCents: body.totalAmountCents,
          paidAmountCents: 0,
          remainingBalanceCents: body.totalAmountCents,
          approvalStatus: "PENDING",
          executionStatus: "UNPAID",
          requestedBy: "user-1",
          approvedBy: null,
          createdAt: "2026-11-29T12:00:00.000Z",
        };
        paymentRequests.push(created);
        return route.fulfill({ json: { success: true, data: { request: created, created: true } } });
      }
      if (body.action === "APPROVE") {
        return route.fulfill({
          status: 403,
          json: { error: { message: "El aprobador debe ser distinto del solicitante." } },
        });
      }
      return route.fulfill({ json: { success: true } });
    });

    await page.route("**/api/finance/channel-imports*", async (route) => {
      if (route.request().method() === "GET") {
        return route.fulfill({ json: { success: true, data: { batches: channelBatches } } });
      }
      const body = route.request().postDataJSON();
      if (body.action === "IMPORT") {
        const batch = {
          id: "50000000-0000-4000-8000-000000000001",
          branchId: body.branchId,
          source: body.source,
          importKey: body.importKey,
          revision: 1,
          status: "IMPORTED",
          fileName: body.fileName,
          fileHash: "abcdef1234567890",
          rowCount: body.rows.length,
          validRowCount: body.rows.length,
          errorRowCount: 0,
          createdAt: "2026-11-29T12:00:00.000Z",
        };
        channelBatches.push(batch);
        return route.fulfill({ json: { success: true, data: { batch, created: true } } });
      }
      if (body.action === "VOID") {
        channelBatches[0].status = "VOIDED";
        return route.fulfill({ json: { success: true, data: { batch: channelBatches[0] } } });
      }
      return route.fulfill({ json: { success: true } });
    });

    await page.goto(`${harness.url}/?view=finance`);

    // 1. Centros de costo
    await expect(page.getByText("Egresos por Centro de Costo")).toBeVisible();
    await expect(page.getByText("Cuadre exacto", { exact: true })).toBeVisible();
    await expect(page.getByText("Sin imputar", { exact: true })).toBeVisible();

    // 2. P&L Congelado
    await expect(page.getByText("Versión v2")).toBeVisible();
    await expect(page.getByText("Nómina alineada a snapshot aprobado")).toBeVisible();

    // 3. Indicadores económicos
    await page.getByRole("button", { name: "Evaluar" }).click();
    await expect(page.getByText("58.00%")).toBeVisible();
    await expect(page.getByText("netSalesCents / orderCount")).toBeVisible();

    // 4. Solicitudes de pago: alta + error 403 segregación visible inline
    await page.getByRole("button", { name: "Nueva solicitud" }).click();
    await page.getByLabel("ID Obligación").fill("FAC-2026-99");
    await page.getByLabel("Descripción").fill("Proveedor abarrotes");
    await page.getByLabel("Monto (MXN)").fill("1250.00");
    await page.getByRole("button", { name: "Registrar", exact: true }).click();
    await expect(page.getByText("FAC-2026-99")).toBeVisible();
    await page.getByRole("button", { name: "Aprobar" }).click();
    await expect(page.getByText("El aprobador debe ser distinto del solicitante.")).toBeVisible();

    // 5. Importaciones multicanal: importar + anular
    await page.getByRole("button", { name: "Importar lote" }).click();
    await page.getByLabel("Clave de lote").fill("uber-2026-11-29");
    await page.getByLabel(/Filas CSV/).fill("ORD-1, 2026-11-29, SKU-1, 2, 180.00");
    await page.getByRole("button", { name: "Importar", exact: true }).click();
    await expect(page.getByText("uber-2026-11-29")).toBeVisible();
    await page.getByRole("button", { name: "Anular" }).click();
    await expect(page.getByText("VOIDED")).toBeVisible();
  });

  test("Bloque Operación, Equipos y Cumplimiento (6 paneles): handoff, aceite, delivery, recurrencias, analítica y planes correctivos", async ({
    page,
  }) => {
    const handoffs: Array<Record<string, unknown>> = [];
    const measurements: Array<Record<string, unknown>> = [];
    const deliveryRecords: Array<Record<string, unknown>> = [];
    const schedules = [
      {
        id: "60000000-0000-4000-8000-000000000001",
        branchId: "20000000-0000-4000-8000-000000000001",
        equipmentId: "30000000-0000-4000-8000-000000000001",
        maintenanceType: "PREVENTIVE",
        frequency: "MONTHLY",
        zone: "Cocina caliente",
        nextScheduledDate: "2026-12-01T12:00:00.000Z",
        isActive: true,
      },
    ];
    const planEvents: Array<Record<string, unknown>> = [];

    await page.route("**/api/operations/shift-handoffs*", (route) => {
      if (route.request().method() === "GET") {
        return route.fulfill({ json: { success: true, data: { handoffs } } });
      }
      if (route.request().method() === "POST") {
        const b = route.request().postDataJSON();
        handoffs.push({
          id: "70000000-0000-4000-8000-000000000001",
          branchId: b.branchId,
          handoffKey: b.handoffKey,
          outgoingShift: b.outgoingShift,
          incomingShift: b.incomingShift,
          status: "PENDING",
          summaryNotes: b.summaryNotes,
          handedOverBy: "u-1",
          acceptedBy: null,
          createdAt: "2026-11-29T12:00:00.000Z",
        });
        return route.fulfill({ json: { success: true, data: { handoff: handoffs[0] } } });
      }
      return route.fulfill({
        status: 403,
        json: { error: { message: "No puedes aceptar tu propia entrega de turno." } },
      });
    });

    await page.route("**/api/operations/oil-measurements*", (route) => {
      if (route.request().method() === "GET") {
        return route.fulfill({ json: { success: true, data: { measurements } } });
      }
      if (route.request().method() === "POST") {
        const b = route.request().postDataJSON();
        measurements.push({
          id: "80000000-0000-4000-8000-000000000001",
          branchId: b.branchId,
          stationName: b.stationName,
          readingValue: b.readingValue,
          unit: b.unit,
          maxAllowedValue: 24,
          status: "CRITICAL",
          oilReplaced: false,
          measuredAt: "2026-11-29T12:00:00.000Z",
        });
        return route.fulfill({ json: { success: true, data: { measurement: measurements[0] } } });
      }
      measurements[0].oilReplaced = true;
      return route.fulfill({ json: { success: true, data: { measurement: measurements[0] } } });
    });

    await page.route("**/api/operations/delivery-availability*", (route) => {
      if (route.request().method() === "GET") {
        return route.fulfill({
          json: { success: true, data: { records: deliveryRecords, controlMode: "MANUAL_REPORTED", remoteControlVerified: false } },
        });
      }
      const b = route.request().postDataJSON();
      deliveryRecords.push({
        id: "90000000-0000-4000-8000-000000000001",
        branchId: b.branchId,
        channel: b.channel,
        status: b.status,
        reason: b.reason,
        estimatedDowntimeMinutes: b.estimatedDowntimeMinutes,
        recordedAt: "2026-11-29T12:00:00.000Z",
      });
      return route.fulfill({ json: { success: true, data: { record: deliveryRecords[0] } } });
    });

    await page.route("**/api/equipment/maintenance/schedules*", (route) => {
      if (route.request().method() === "GET") {
        return route.fulfill({ json: { success: true, data: { schedules } } });
      }
      schedules[0].isActive = !schedules[0].isActive;
      return route.fulfill({ json: { success: true, data: { schedule: schedules[0] } } });
    });

    await page.route("**/api/equipment/*/maintenance/analytics", (route) =>
      route.fulfill({
        json: {
          success: true,
          data: {
            analytics: {
              totalOrders: 6,
              completedOrders: 5,
              correctiveOrEmergencyCount: 4,
              recentRecurrenceCount: 3,
              recurrenceWindowDays: 90,
              totalDowntimeMinutes: 420,
              totalCostCents: 1850000,
              purchasePriceCents: 2500000,
              costToPurchaseRatio: 0.74,
              recommendation: "REPLACE",
              reasons: ["Costo acumulado supera 70% del valor de compra."],
            },
          },
        },
      }),
    );

    await page.route("**/api/compliance/action-plans/*/lifecycle", (route) => {
      if (route.request().method() === "GET") {
        return route.fulfill({
          json: {
            success: true,
            data: { plan: { id: "plan-1", status: "CLOSED" }, events: planEvents },
          },
        });
      }
      const b = route.request().postDataJSON();
      planEvents.push({
        id: `ev-${planEvents.length + 1}`,
        eventType: b.action === "CLOSE" ? "CLOSED" : "REOPENED",
        actorId: "u-1",
        verifierId: "u-2",
        actionSummary: b.actionSummary ?? null,
        evidenceId: b.evidenceId ?? null,
        reason: b.reason ?? null,
        createdAt: "2026-11-29T12:00:00.000Z",
      });
      return route.fulfill({ json: { success: true } });
    });

    await page.goto(`${harness.url}/?view=ops`);

    // 1. Entrega de turno + bloqueo autoaceptación 403
    await page.getByRole("button", { name: "Registrar entrega" }).click();
    await page.getByLabel("Pendiente clave").fill("Revisar cámara fría");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByText("MATUTINO → VESPERTINO")).toBeVisible();
    await page.getByRole("button", { name: "Aceptar recepción" }).click();
    await expect(page.getByText("No puedes aceptar tu propia entrega de turno.")).toBeVisible();

    // 2. Aceite + recambio
    await page.getByRole("button", { name: "Nueva lectura" }).click();
    await page.getByLabel("Lectura").fill("27");
    await page.getByRole("button", { name: "Registrar", exact: true }).first().click();
    await expect(page.getByText("CRITICAL")).toBeVisible();
    await page.getByRole("button", { name: "Marcar recambio" }).click();
    await expect(page.getByText("Reemplazado")).toBeVisible();

    // 3. Delivery manual
    await expect(page.getByText("Reporte manual")).toBeVisible();
    await page.getByRole("button", { name: "Registrar estado" }).click();
    await page.getByLabel("Motivo").fill("Sin empaques");
    await page.getByRole("button", { name: "Registrar", exact: true }).last().click();
    await expect(page.getByText("Sin empaques")).toBeVisible();

    // 4. Recurrencias de mantenimiento
    await expect(page.getByText("Cocina caliente")).toBeVisible();
    await page.getByRole("button", { name: "Pausar" }).click();
    await expect(page.getByText("PAUSADA", { exact: true })).toBeVisible();

    // 5. Analítica del equipo
    await expect(page.getByText("Evaluar reemplazo")).toBeVisible();
    await expect(page.getByText("Costo acumulado supera 70% del valor de compra.")).toBeVisible();

    // 6. Plan correctivo (cierre + bitácora)
    await page.getByLabel("ID del Plan Correctivo").fill("11111111-1111-4111-8111-111111111111");
    await page.getByPlaceholder("Resumen de acción ejecutada").fill("Se reemplazó empaque térmico");
    await page.getByPlaceholder("UUID de evidencia verificada").fill("22222222-2222-4222-8222-222222222222");
    await page.getByRole("button", { name: "Cerrar con evidencia" }).click();
    await expect(page.getByText("Se reemplazó empaque térmico")).toBeVisible();
  });
});
