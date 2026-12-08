/**
 * IMSS Parser Service
 * Generates SUA and IDSE format files for Mexican Social Security (IMSS)
 * 
 * SUA = Sistema Único de Autodeterminación (Salary update reports)
 * IDSE = IMSS Desde Su Empresa (Employee movements: alta, baja, modificación)
 */

/** UMA diaria vigente 2026 en MXN (tope legal Art. 28 LSS = 25 UMAs). */
export const UMA_DIARIA_2026_MXN = 113.14;
export const IMSS_MAX_SDI_UMAS = 25;

export interface CalculateSDIOptions {
  /** Componente variable diario promedio del bimestre anterior (salario mixto/variable). */
  variableDailyComponent?: number;
  /** UMA diaria vigente en MXN (default 2026: $113.14). */
  umaDaily?: number;
}

/**
 * Calculate SDI (Salario Diario Integrado) conforme a Arts. 27, 28 y 30 LSS.
 * - Factor primer año ≈ 1.0493 (aguinaldo 15 días + prima vacacional 25% de 12 días).
 * - Soporta salario mixto/variable (`variableDailyComponent`).
 * - Aplica tope máximo legal de 25 UMAs diarias (Art. 28 LSS).
 */
export function calculateSDI(
  dailySalary: number,
  yearsOfService: number = 0,
  options?: CalculateSDIOptions
): number {
  const variableDaily = Math.max(0, options?.variableDailyComponent ?? 0);
  if (dailySalary <= 0 && variableDaily <= 0) return 0;

  // Vacation days per Mexican LFT
  const vacationDays = getVacationDays(yearsOfService);
  const vacationPremium = vacationDays * 0.25; // 25% prima vacacional
  const aguinaldo = 15; // Minimum 15 days per year

  const integrationFactor = 1 + (aguinaldo + vacationPremium) / 365;
  const rawSdi = dailySalary * integrationFactor + variableDaily;
  const umaDaily = options?.umaDaily ?? UMA_DIARIA_2026_MXN;
  const maxSdi = Math.round(IMSS_MAX_SDI_UMAS * umaDaily * 100) / 100;
  const capped = Math.min(rawSdi, maxSdi);
  return Math.round(capped * 100) / 100;
}

function getVacationDays(yearsOfService: number): number {
  if (yearsOfService <= 0) return 12;
  if (yearsOfService === 1) return 12;
  if (yearsOfService === 2) return 14;
  if (yearsOfService === 3) return 16;
  if (yearsOfService === 4) return 18;
  if (yearsOfService === 5) return 20;
  if (yearsOfService <= 10) return 22;
  if (yearsOfService <= 15) return 24;
  if (yearsOfService <= 20) return 26;
  if (yearsOfService <= 25) return 28;
  if (yearsOfService <= 30) return 30;
  if (yearsOfService <= 35) return 32;
  return 34;
}

/**
 * Format a string to fixed width with right padding
 */
function padRight(str: string, length: number): string {
  return (str || '').substring(0, length).padEnd(length, ' ');
}

/**
 * Format date from ISO to DDMMAAAA
 */
function formatDateIMSS(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) throw new Error('Fecha IMSS inválida');
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== dateStr) throw new Error('Fecha IMSS inválida');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = String(d.getUTCFullYear());
  return `${dd}${mm}${yyyy}`;
}

export interface ImssFileMovement {
  userId: string;
  nss: string;
  curp: string;
  rfc: string;
  name: string;
  /** Campos explícitos recomendados para evitar ambigüedad en apellidos compuestos. */
  firstName?: string;
  paternalLastName?: string;
  maternalLastName?: string;
  /** Tipo de salario IMSS: '0' fijo (default), '1' variable, '2' mixto. */
  salaryType?: '0' | '1' | '2';
  hireDate: string;
  effectiveDate: string;
  baseSalaryCents: number;
  sdiCents: number;
  movementType: 'ALTA' | 'BAJA' | 'MOD_SALARIO';
}

interface BuildOptions {
  registroPatronal: string;
  fechaMovimiento: string;
  layoutVersion?: string;
}

const MOVEMENT_CODES = { ALTA: '08', BAJA: '02', MOD_SALARIO: '07' } as const;

function validateMovements(movements: ImssFileMovement[], options: BuildOptions) {
  if (!movements.length) throw new Error('El archivo no puede estar vacío');
  if (!/^[A-Z0-9]\d{10}$/.test(options.registroPatronal)) throw new Error('Registro patronal inválido');
  formatDateIMSS(options.fechaMovimiento);
  for (const row of movements) {
    if (!Number.isSafeInteger(row.sdiCents) || row.sdiCents <= 0 || row.sdiCents > 9999999) throw new Error('SDI inválido para el layout IMSS');
    if (!Number.isSafeInteger(row.baseSalaryCents) || row.baseSalaryCents <= 0) throw new Error('Salario base inválido');
    if (!validateNSS(row.nss) || !validateCURP(row.curp) || !validateRFC(row.rfc)) throw new Error('Identidad IMSS incompleta');
    if (!MOVEMENT_CODES[row.movementType]) throw new Error('Tipo de movimiento inválido');
    formatDateIMSS(row.effectiveDate);
    formatDateIMSS(row.hireDate);
  }
}

function normalizeImssText(value: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function employeeName(row: ImssFileMovement) {
  const parts = row.name.trim().toUpperCase().split(/\s+/);
  return [parts[0] || '', parts[1] || '', parts.slice(2).join(' ') || parts[0] || ''];
}

/**
 * Resuelve [apellidoPaterno, apellidoMaterno, nombre] para DISPMAG oficial.
 * Si el registro trae campos explícitos, los usa; si solo viene `users.name` en
 * orden natural mexicano ("Juan Carlos Perez Lopez"), extrae los dos últimos
 * tokens como apellidos y el resto como nombre(s).
 */
export function splitMexicanNameForDispmag(row: ImssFileMovement): [string, string, string] {
  if (row.paternalLastName || row.firstName) {
    return [
      normalizeImssText(row.paternalLastName || ''),
      normalizeImssText(row.maternalLastName || ''),
      normalizeImssText(row.firstName || ''),
    ];
  }
  const parts = normalizeImssText(row.name).split(' ').filter(Boolean);
  if (parts.length === 0) return ['', '', ''];
  if (parts.length === 1) return [parts[0], '', parts[0]];
  if (parts.length === 2) return [parts[1], '', parts[0]];
  const maternal = parts[parts.length - 1];
  const paternal = parts[parts.length - 2];
  const first = parts.slice(0, -2).join(' ');
  return [paternal, maternal, first];
}

/**
 * Renderiza el layout oficial IMSS IDSE DISPMAG de ancho fijo (exactamente 168 caracteres por línea, sin pipes).
 */
export function renderIdseDispmag168(movements: ImssFileMovement[], options: BuildOptions): string {
  validateMovements(movements, options);
  const lines: string[] = [];

  for (const row of movements) {
    const [paternal, maternal, first] = splitMexicanNameForDispmag(row);
    const sbc6 = String(Math.min(row.sdiCents, 999999)).padStart(6, '0');
    const salaryType = row.salaryType ?? '0';
    const causeOfBaja = row.movementType === 'BAJA' ? '1' : ' ';

    const line = [
      padRight(options.registroPatronal.toUpperCase(), 11), // 1-11 (11)
      padRight(row.nss, 11),                                // 12-22 (11)
      padRight(paternal, 27),                               // 23-49 (27)
      padRight(maternal, 27),                               // 50-76 (27)
      padRight(first, 27),                                  // 77-103 (27)
      sbc6,                                                 // 104-109 (6)
      '      ',                                             // 110-115 (6) filler
      '1',                                                  // 116 (1) tipo trabajador permanente
      salaryType,                                           // 117 (1) tipo salario (0 fijo, 1 var, 2 mixto)
      '0',                                                  // 118 (1) jornada normal
      formatDateIMSS(row.effectiveDate),                    // 119-126 (8) DDMMAAAA
      '000',                                                // 127-129 (3) UMF
      '  ',                                                 // 130-131 (2) filler
      MOVEMENT_CODES[row.movementType],                     // 132-133 (2) 08/02/07
      '00000',                                              // 134-138 (5) guía
      '          ',                                         // 139-148 (10) clave trabajador
      causeOfBaja,                                          // 149 (1) causa baja
      padRight(row.curp.toUpperCase(), 18),                 // 150-167 (18) CURP
      '9',                                                  // 168 (1) identificador formato
    ].join('');

    lines.push(line);
  }

  return lines.join('\r\n');
}

function renderIdse(movements: ImssFileMovement[], options: BuildOptions) {
  validateMovements(movements, options);
  const lines = [`HD|${options.registroPatronal}|${String(movements.length).padStart(5, '0')}|${formatDateIMSS(options.fechaMovimiento)}|PULSO_SISTEMA`];
  for (const row of movements) {
    const names = employeeName(row);
    lines.push(['DT', row.nss, row.curp.toUpperCase(), padRight(row.rfc.toUpperCase(), 13),
      ...names.map(name => padRight(name, 27)), row.sdiCents.toString().padStart(7, '0'), MOVEMENT_CODES[row.movementType],
      formatDateIMSS(row.effectiveDate), '1', '1', row.movementType === 'BAJA' ? formatDateIMSS(row.effectiveDate) : '00000000'].join('|'));
  }
  lines.push(`TR|${String(movements.length).padStart(5, '0')}`);
  return lines.join('\r\n');
}

function renderSua(movements: ImssFileMovement[], options: BuildOptions) {
  validateMovements(movements, options);
  if (movements.some(row => row.movementType !== 'MOD_SALARIO')) throw new Error('SUA solo admite modificación salarial');
  return movements.map(row => [row.nss, row.sdiCents.toString().padStart(7, '0'), formatDateIMSS(row.effectiveDate), options.registroPatronal,
    ...employeeName(row).map(name => padRight(name, 27)), '01', '01', formatDateIMSS(row.hireDate)].join('')).join('\r\n');
}

async function fileResult(content: string, lineCount: number, layoutVersion: string) {
  // Web Crypto evita importar node:crypto en las pantallas que usan validadores.
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(content));
  const sha256 = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('');
  return { content, sha256, lineCount, layoutVersion };
}

/**
 * Genera archivo IDSE.
 * - Default: `IDSE_DISPMAG_168` (layout oficial DISPMAG de 168 bytes sin pipes).
 * - Compatibilidad legacy: `IDSE_2025_v1`.
 */
export async function buildIdseFile(movements: ImssFileMovement[], options: BuildOptions) {
  const version = options.layoutVersion ?? 'IDSE_DISPMAG_168';
  if (version === 'IDSE_DISPMAG_168') {
    return fileResult(renderIdseDispmag168(movements, options), movements.length, 'IDSE_DISPMAG_168');
  }
  if (version === 'IDSE_2025_v1') {
    return fileResult(renderIdse(movements, options), movements.length, 'IDSE_2025_v1');
  }
  throw new Error('La versión IDSE no está soportada');
}

export async function buildSuaFile(movements: ImssFileMovement[], options: BuildOptions) {
  if (options.layoutVersion && options.layoutVersion !== 'SUA_AFIL_v1') throw new Error('La versión SUA no está soportada');
  return fileResult(renderSua(movements, options), movements.length, 'SUA_AFIL_v1');
}

/**
 * Validate NSS format (11 digits)
 */
export function validateNSS(nss: string): boolean {
  return /^\d{11}$/.test(nss);
}

/**
 * Validate CURP format (18 alphanumeric characters)
 */
export function validateCURP(curp: string): boolean {
  return /^[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d$/.test(curp.toUpperCase());
}

/**
 * Validate RFC format (12-13 characters)
 */
export function validateRFC(rfc: string): boolean {
  return /^[A-Z&Ñ]{3,4}\d{6}[A-Z0-9]{3}$/.test(rfc.toUpperCase());
}
