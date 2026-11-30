import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from 'dotenv';

/**
 * QSR-11 — correcciones históricas de transferencias (P0-01).
 *
 * Uso:
 *   npx tsx scripts/corrections/qsr-transfer-history.ts --company=<uuid> [--limit=500]
 *   npx tsx scripts/corrections/qsr-transfer-history.ts --apply=<aprobaciones.json>
 *
 * Sin `--apply` sólo genera el dry-run: propuesta por partida, valor
 * conciliado, evidencia y clasificación (RECONSTRUCTIBLE / REVIEW_REQUIRED /
 * SIN_EVIDENCIA). No escribe nada.
 *
 * Con `--apply` se aplican **sólo** las partidas aprobadas del archivo, que debe
 * traer companyId, actorId, actorRole (>= ADMIN), reason (>= 10 caracteres),
 * backupReference (>= 6) y `approvals[{ transferItemId, allocations[{ sourceBatchId, quantity }] }]`
 * copiados del dry-run. Cada partida se revalida dentro de la transacción; un
 * plan viejo, una partida ambigua o sin evidencia detiene todo el lote.
 *
 * No imprime credenciales ni PII. Requiere DATABASE_URL en el entorno.
 */

export interface ScriptOptions {
  companyId: string;
  limit: number;
  applyFile?: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseCorrectionArgs(args: string[]): ScriptOptions {
  const options = new Map<string, string>();
  const valid = /^--(company|limit|apply)=(.+)$/;
  for (const arg of args) {
    const match = valid.exec(arg);
    if (!match || options.has(match[1])) throw new Error('Opciones inválidas o duplicadas');
    options.set(match[1], match[2]);
  }

  const applyFile = options.get('apply');
  let companyId = options.get('company');

  if (applyFile) {
    const payload = JSON.parse(readFileSync(resolve(applyFile), 'utf8')) as { companyId?: unknown };
    const fromFile = typeof payload.companyId === 'string' ? payload.companyId : undefined;
    if (companyId && fromFile && companyId !== fromFile) {
      throw new Error('--company no coincide con companyId del archivo de aprobaciones');
    }
    companyId = companyId ?? fromFile;
  }

  if (!companyId || !UUID_RE.test(companyId)) throw new Error('Se requiere --company=<uuid>');

  const limit = options.has('limit') ? Number(options.get('limit')) : 500;
  if (!Number.isInteger(limit) || limit < 1 || limit > 5000) {
    throw new Error('--limit debe ser un entero entre 1 y 5000');
  }

  return { companyId, limit, applyFile };
}

async function main() {
  const options = parseCorrectionArgs(process.argv.slice(2));

  config({ path: '.env.local', quiet: true });
  config({ path: '.env', quiet: true });
  if (!process.env.DATABASE_URL) throw new Error('Falta DATABASE_URL');

  const {
    buildTransferHistoryProposal,
    applyTransferHistoryCorrection,
  } = await import('../../lib/services/transfer-history-correction');

  if (options.applyFile) {
    const payload = JSON.parse(readFileSync(resolve(options.applyFile), 'utf8'));
    const result = await applyTransferHistoryCorrection({ ...payload, companyId: options.companyId });
    console.log(JSON.stringify({ mode: 'apply', ...result }, null, 2));
    return;
  }

  const proposal = await buildTransferHistoryProposal(options.companyId, { limit: options.limit });
  console.log(JSON.stringify({ mode: 'dry-run', ...proposal }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    const code = typeof error?.code === 'string' ? error.code : 'UNKNOWN';
    const motivos = Array.isArray(error?.motivos) ? error.motivos : [];
    console.error(JSON.stringify({ ok: false, code, message: String(error?.message ?? error), motivos }, null, 2));
    process.exitCode = 1;
  });
}
