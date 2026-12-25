import { db } from "@/lib/db";
import { shiftSessions, users, branches, holidays } from "@/lib/db/schema";
import { eq, and, gte, lte } from "drizzle-orm";
import { LaborCalendarRulesService } from "./labor-calendar-rules";

export interface CalculateOvertimeOptions {
    simulationWeeklyHours?: number;
    targetYear?: number;
}

export interface OvertimeRule {
    id: string;
    name: string;
    description: string;
    multiplier: number; // 1.0 = normal, 2.0 = double, 3.0 = triple
    appliesTo: "diurnal" | "nocturnal" | "weekly" | "holiday";
    thresholdMinutes: number; // Minutes after which this rule applies
    maxMinutes?: number; // Maximum minutes this rule can apply
}

export interface OvertimeCalculation {
    userId: string;
    userName: string;
    branchId: string;
    branchName: string;
    periodStart: Date;
    periodEnd: Date;
    weeklyHoursThreshold: number; // LFT statutory or simulated weekly threshold (48, 46, 44, 40)
    regularMinutes: number;
    overtimeMinutes: {
        diurnal: number; // Horas extras diurnas (2x)
        nocturnal: number; // Horas extras nocturnas (3x)
        holiday: number; // Horas en día festivo (3x)
        weekly: number; // Horas extras semanales (2x)
    };
    totalOvertimeMinutes: number;
    sessions: ShiftSessionSummary[];
}

export interface ShiftSessionSummary {
    id: string;
    date: Date;
    startTime: Date;
    endTime: Date;
    totalWorkMinutes: number;
    isNightShift: boolean;
    isHoliday: boolean;
    isWeeklyOvertime: boolean;
    overtimeBreakdown: {
        diurnal: number;
        nocturnal: number;
        holiday: number;
        weekly: number;
    };
}

// Ley Federal del Trabajo (LFT) - México
// Art. 60: Diurna (06:00-20:00), Nocturna (20:00-06:00), Mixta (< 3.5h nocturnas; >= 3.5h se reputa nocturna)
// Art. 61: Duración máxima: 8h diurna, 7.5h mixta, 7h nocturna
// Arts. 66-68: Primeras 9h extra semanales = 2x (doble); excedente = 3x (triple)
// Art. 71: Prima dominical = +25% mínimo
// Arts. 74-75: Días de descanso obligatorio = 3x (salario normal + doble)

const OVERTIME_RULES: OvertimeRule[] = [
    {
        id: "diurnal_overtime",
        name: "Horas Extras Diurnas",
        description: "Horas extras trabajadas en horario diurno (06:00 - 20:00, Art. 60-61 LFT)",
        multiplier: 2.0,
        appliesTo: "diurnal",
        thresholdMinutes: 480, // Después de 8h diurnas (7.5h en jornada mixta)
        maxMinutes: undefined
    },
    {
        id: "nocturnal_overtime",
        name: "Horas Extras Nocturnas",
        description: "Horas extras trabajadas en horario nocturno (20:00 - 06:00, Art. 60-61 LFT)",
        multiplier: 3.0,
        appliesTo: "nocturnal",
        thresholdMinutes: 420, // Después de 7h en jornada nocturna
        maxMinutes: undefined
    },
    {
        id: "holiday_overtime",
        name: "Horas en Día Festivo",
        description: "Horas trabajadas en día de descanso obligatorio (Art. 74-75 LFT)",
        multiplier: 3.0,
        appliesTo: "holiday",
        thresholdMinutes: 0, // All hours on holiday are 3x
        maxMinutes: undefined
    },
    {
        id: "weekly_overtime",
        name: "Horas Extras Semanales",
        description: "Horas trabajadas que exceden el límite semanal vigente (Art. 66-68 LFT)",
        multiplier: 2.0,
        appliesTo: "weekly",
        thresholdMinutes: 2880, // 48 hours * 60 minutes (2026; transición gradual a 40h en 2030)
        maxMinutes: undefined
    }
];

/** Normaliza un Date o un texto de fecha a la llave "YYYY-MM-DD". */
function toDayKey(value: Date | string): string {
    if (typeof value === "string") return value.slice(0, 10);
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
}

const NIGHT_SHIFT_START = 20; // 20:00 (Art. 60 LFT)
const NIGHT_SHIFT_END = 6; // 06:00 (Art. 60 LFT)
const MIXED_TO_NIGHT_THRESHOLD_MINUTES = 210; // 3.5 horas (Art. 60 LFT)
const MAX_DAILY_HOURS_DIURNAL = 8; // 480 min (Art. 61 LFT)
const MAX_DAILY_HOURS_MIXED = 7.5; // 450 min (Art. 61 LFT)
const MAX_DAILY_HOURS_NOCTURNAL = 7; // 420 min (Art. 61 LFT)

export class LaborCalculator {
    /**
     * Calculate overtime for a user in a given period
     */
    static async calculateOvertime(
        userId: string,
        startDate: Date,
        endDate: Date,
        options?: CalculateOvertimeOptions
    ): Promise<OvertimeCalculation> {
        // Get user data
        const user = await db.query.users.findFirst({
            where: eq(users.id, userId)
        });

        if (!user) {
            throw new Error(`User ${userId} not found`);
        }

        // Get shift sessions in period
        const sessions = await db.query.shiftSessions.findMany({
            where: and(
                eq(shiftSessions.userId, userId),
                gte(shiftSessions.startedAt, startDate),
                lte(shiftSessions.startedAt, endDate),
                eq(shiftSessions.status, "COMPLETED")
            ),
            orderBy: [shiftSessions.startedAt]
        });

        // Get user's branch
        const branch = user.branchId
            ? await db.query.branches.findFirst({
                  where: eq(branches.id, user.branchId)
              })
            : null;

        // Días festivos de la company, precargados una sola vez para todo el
        // período (antes esto era un TODO y la prima de festivo nunca aplicaba
        // salvo en domingo).
        const holidayDates = await this.loadHolidayDates(user.companyId);

        // Group shift sessions by ISO week to calculate statutory weekly overtime (LFT Art. 68)
        // Resolve weekly limit dynamically via LaborCalendarRulesService or simulation options
        const targetYear = options?.targetYear || startDate.getFullYear();
        const rule = LaborCalendarRulesService.getRulesForYear(targetYear);
        const weeklyLimitHours = options?.simulationWeeklyHours ?? rule.maxWeeklyHours;

        const weeklyMinutesMap = new Map<string, number>();
        const weeklyDailyOvertimeMap = new Map<string, number>();
        const sessionSummaries: ShiftSessionSummary[] = [];

        let totalDiurnal = 0;
        let totalNocturnal = 0;
        let totalHoliday = 0;
        let totalWorkMinutesAll = 0;

        for (const session of sessions) {
            const summary = this.analyzeSession(session, holidayDates);
            sessionSummaries.push(summary);

            totalDiurnal += summary.overtimeBreakdown.diurnal;
            totalNocturnal += summary.overtimeBreakdown.nocturnal;
            totalHoliday += summary.overtimeBreakdown.holiday;
            totalWorkMinutesAll += summary.totalWorkMinutes;

            const sessionDate = new Date(session.startedAt);
            const weekKey = this.getWeekKey(sessionDate);
            weeklyMinutesMap.set(weekKey, (weeklyMinutesMap.get(weekKey) || 0) + summary.totalWorkMinutes);
            const dailyOvertimeInSession =
                summary.overtimeBreakdown.diurnal +
                summary.overtimeBreakdown.nocturnal +
                summary.overtimeBreakdown.holiday;
            weeklyDailyOvertimeMap.set(weekKey, (weeklyDailyOvertimeMap.get(weekKey) || 0) + dailyOvertimeInSession);
        }

        // Calculate weekly overtime per week (only hours exceeding weeklyLimitHours not already counted in daily overtime or holiday)
        let totalWeekly = 0;
        for (const [weekKey, weekMinutes] of weeklyMinutesMap.entries()) {
            if (weekMinutes > weeklyLimitHours * 60) {
                const excessOverWeeklyLimit = weekMinutes - weeklyLimitHours * 60;
                const dailyOvertimeInWeek = weeklyDailyOvertimeMap.get(weekKey) || 0;
                const netWeekly = Math.max(0, excessOverWeeklyLimit - dailyOvertimeInWeek);
                totalWeekly += netWeekly;
            }
        }

        const totalOvertime = totalDiurnal + totalNocturnal + totalHoliday + totalWeekly;
        const totalRegular = Math.max(0, totalWorkMinutesAll - totalOvertime);

        return {
            userId,
            userName: user.name || "Unknown",
            branchId: user.branchId || "N/A",
            branchName: branch?.name || "N/A",
            periodStart: startDate,
            periodEnd: endDate,
            weeklyHoursThreshold: weeklyLimitHours,
            regularMinutes: totalRegular,
            overtimeMinutes: {
                diurnal: totalDiurnal,
                nocturnal: totalNocturnal,
                holiday: totalHoliday,
                weekly: totalWeekly
            },
            totalOvertimeMinutes: totalOvertime,
            sessions: sessionSummaries
        };
    }

    /**
     * Analyze a single shift session for overtime
     */
    private static analyzeSession(session: any, holidayDates?: Set<string>): ShiftSessionSummary {
        const startTime = new Date(session.startedAt);
        const endTime = session.endedAt ? new Date(session.endedAt) : new Date();
        const totalWorkMinutes = session.totalWorkMinutes || 0;

        // Check if night shift
        const isNightShift = this.isNightShift(startTime, endTime);

        // Check if holiday
        const isHoliday = this.isHoliday(startTime, holidayDates);

        // Check if weekly overtime (will be calculated in aggregate)
        const isWeeklyOvertime = false; // Calculated separately

        // Calculate overtime breakdown
        const breakdown = this.calculateSessionOvertime(
            startTime,
            endTime,
            totalWorkMinutes,
            isNightShift,
            isHoliday
        );

        return {
            id: session.id,
            date: startTime,
            startTime,
            endTime,
            totalWorkMinutes,
            isNightShift,
            isHoliday,
            isWeeklyOvertime,
            overtimeBreakdown: breakdown
        };
    }

    /**
     * Calculate overtime breakdown for a session
     */
    private static calculateSessionOvertime(
        startTime: Date,
        endTime: Date,
        totalMinutes: number,
        isNightShift: boolean,
        isHoliday: boolean
    ): { diurnal: number; nocturnal: number; holiday: number; weekly: number } {
        let diurnal = 0;
        let nocturnal = 0;
        let holiday = 0;
        const weekly = 0;

        // If holiday, all hours are 3x (LFT Art. 75)
        if (isHoliday) {
            holiday = totalMinutes;
            return { diurnal, nocturnal, holiday, weekly };
        }

        // Apply daily thresholds per LFT Art. 60-61:
        // - Nocturna (>= 3.5h entre 20:00-06:00): 7h (420 min)
        // - Mixta (> 0 y < 3.5h entre 20:00-06:00): 7.5h (450 min)
        // - Diurna (06:00-20:00): 8h (480 min)
        const nightMinutes = this.calculateNightMinutes(startTime, endTime);
        const effectiveNightShift = isNightShift || nightMinutes >= MIXED_TO_NIGHT_THRESHOLD_MINUTES;
        const isMixedShift = !effectiveNightShift && nightMinutes > 0;
        const maxDaily = effectiveNightShift
            ? MAX_DAILY_HOURS_NOCTURNAL * 60
            : isMixedShift
                ? MAX_DAILY_HOURS_MIXED * 60
                : MAX_DAILY_HOURS_DIURNAL * 60;

        if (totalMinutes <= maxDaily) {
            // No daily overtime! Regular hours stay regular, overtime is 0.
            return { diurnal: 0, nocturnal: 0, holiday: 0, weekly: 0 };
        }

        // Overtime applies ONLY to minutes exceeding maxDaily
        const overtimeMinutes = totalMinutes - maxDaily;

        if (effectiveNightShift) {
            // Night shift: overtime is nocturnal
            nocturnal = overtimeMinutes;
        } else {
            // Day / mixed shift: if shift extended past 20:00, count night portion as nocturnal
            const nightOvertime = Math.min(overtimeMinutes, nightMinutes);
            const dayOvertime = Math.max(0, overtimeMinutes - nightOvertime);
            diurnal = dayOvertime;
            nocturnal = nightOvertime;
        }

        return { diurnal, nocturnal, holiday, weekly };
    }

    /**
     * Get ISO week key for grouping weekly hours (LFT Art. 68)
     */
    private static getWeekKey(date: Date): string {
        const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
        const dayNum = d.getUTCDay() || 7;
        d.setUTCDate(d.getUTCDate() + 4 - dayNum);
        const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
        const weekNo = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
        return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
    }

    /**
     * Calculate minutes worked during night hours (20:00 - 06:00, LFT Art. 60)
     */
    private static calculateNightMinutes(start: Date, end: Date): number {
        let nightMinutes = 0;
        const current = new Date(start);

        while (current < end) {
            const hour = current.getHours();
            if (hour >= NIGHT_SHIFT_START || hour < NIGHT_SHIFT_END) {
                nightMinutes++;
            }
            current.setMinutes(current.getMinutes() + 1);
        }

        return nightMinutes;
    }

    /**
     * Check if shift qualifies as nocturnal under LFT Art. 60 (>= 3.5h between 20:00 and 06:00)
     */
    private static isNightShift(start: Date, end: Date): boolean {
        return this.calculateNightMinutes(start, end) >= MIXED_TO_NIGHT_THRESHOLD_MINUTES;
    }

    /**
     * Check if date is a holiday.
     *
     * `holidayDates` es el conjunto de días festivos de la company en formato
     * "YYYY-MM-DD", precargado por `calculateOvertime` desde la tabla
     * `holidays` (una consulta por período, no una por sesión). Si no se
     * provee, solo aplica la regla de domingo.
     */
    private static isHoliday(date: Date, holidayDates?: Set<string>): boolean {
        // Día de descanso obligatorio declarado por la company o LFT (LFT art. 74).
        // Nota: El domingo es día de descanso ordinario con prima dominical (+25%, art. 71 LFT),
        // no genera salario triple de día festivo (art. 75 LFT).
        return holidayDates?.has(toDayKey(date)) ?? false;
    }

    /**
     * Load the company's holiday dates for a period as a "YYYY-MM-DD" set.
     * Devuelve un set vacío si el usuario no tiene company asignada.
     */
    private static async loadHolidayDates(
        companyId: string | null | undefined
    ): Promise<Set<string>> {
        if (!companyId) return new Set();
        const rows = await db
            .select({ date: holidays.date })
            .from(holidays)
            .where(eq(holidays.companyId, companyId));
        return new Set(rows.map(r => toDayKey(r.date)));
    }

    /**
     * Calculate overtime cost.
     *
     * @deprecated NO usar para costear nómina. `calculateOvertime` clasifica la
     * jornada COMPLETA en `overtimeMinutes.diurnal`/`.nocturnal` — no solo los
     * minutos que exceden el umbral (ver `calculateSessionOvertime`, rama
     * `totalMinutes <= maxDaily`). En consecuencia `regularMinutes` sale
     * siempre en 0 y este método multiplicaría la jornada ordinaria por 2x/3x
     * encima del sueldo base. Para el costo de nómina usar
     * `lib/services/labor-cost-service.ts`, que hace su propia clasificación.
     */
    static calculateOvertimeCost(
        hourlyRate: number,
        overtime: OvertimeCalculation
    ): {
        diurnalCost: number;
        nocturnalCost: number;
        holidayCost: number;
        weeklyCost: number;
        totalCost: number;
    } {
        const diurnalCost = (overtime.overtimeMinutes.diurnal / 60) * hourlyRate * 2;
        const nocturnalCost = (overtime.overtimeMinutes.nocturnal / 60) * hourlyRate * 3;
        const holidayCost = (overtime.overtimeMinutes.holiday / 60) * hourlyRate * 3;
        const weeklyCost = (overtime.overtimeMinutes.weekly / 60) * hourlyRate * 2;

        return {
            diurnalCost,
            nocturnalCost,
            holidayCost,
            weeklyCost,
            totalCost: diurnalCost + nocturnalCost + holidayCost + weeklyCost
        };
    }

    /**
     * Get overtime rules
     */
    static getOvertimeRules(): OvertimeRule[] {
        return OVERTIME_RULES;
    }

    /**
     * Format minutes to hours string
     */
    static formatMinutes(minutes: number): string {
        const hours = Math.floor(minutes / 60);
        const mins = Math.round(minutes % 60);
        return `${hours}h ${mins}m`;
    }
}
