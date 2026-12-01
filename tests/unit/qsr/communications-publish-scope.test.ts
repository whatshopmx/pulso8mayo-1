import { describe, expect, it } from 'vitest';
import {
  pickEditableCommunicationFields,
  validateAnnouncementScope,
  type CommunicationActor,
} from '@/lib/services/communication-access';

/**
 * QSR-17 — alcance de publicación (P1-05).
 *
 * La lectura por audiencia (QSR-16) no impide que un rol de sucursal publique
 * para toda la empresa omitiendo `branchId` o cambiando `targetType`. Estas son
 * las pruebas negativas por omisión y manipulación, más el contrato de la
 * transición: ni estado, ni autor, ni métricas se aceptan desde el cuerpo.
 */

const EMPRESA = 'company-a';
const A1 = 'branch-a1';
const A2 = 'branch-a2';

const actor = (role: string, branchId: string | null = null): CommunicationActor => ({
  companyId: EMPRESA,
  userId: 'actor',
  role,
  branchId,
  department: 'COCINA',
});

const audiencia = (targetType: 'INDIVIDUAL' | 'DEPARTMENT' | 'BRANCH' | 'COMPANY', targetIds?: string[] | null) =>
  ({ targetType, targetIds: targetIds ?? null });

describe('QSR-17: publicación de la empresa', () => {
  it('ADMIN y OWNER publican para toda la empresa', () => {
    for (const role of ['ADMIN', 'OWNER', 'SUPER_ADMIN']) {
      expect(validateAnnouncementScope(actor(role), { audience: audiencia('COMPANY') }))
        .toEqual({ ok: true, branchId: null });
    }
  });

  it('un rol corporativo conserva la sucursal que pida y exige audiencia cuando aplica', () => {
    const admin = actor('ADMIN');
    expect(validateAnnouncementScope(admin, { branchId: A2, audience: audiencia('BRANCH', [A2]) }))
      .toEqual({ ok: true, branchId: A2 });
    expect(validateAnnouncementScope(admin, { audience: audiencia('BRANCH') }))
      .toMatchObject({ ok: false, code: 'AUDIENCE_REQUIRED' });
    for (const tipo of ['INDIVIDUAL', 'DEPARTMENT'] as const) {
      expect(validateAnnouncementScope(admin, { audience: audiencia(tipo) }))
        .toMatchObject({ ok: false, code: 'AUDIENCE_REQUIRED' });
    }
  });
});

describe('QSR-17: un rol de sucursal no obtiene alcance corporativo', () => {
  it('rechaza publicar para toda la empresa', () => {
    for (const role of ['GERENTE', 'SUPERVISOR']) {
      expect(validateAnnouncementScope(actor(role, A1), { audience: audiencia('COMPANY') }))
        .toMatchObject({ ok: false, code: 'BRANCH_SCOPE' });
    }
  });

  it('omitiendo branchId la publicación queda en su sucursal, no en la empresa', () => {
    const result = validateAnnouncementScope(actor('GERENTE', A1), { audience: audiencia('INDIVIDUAL', ['u1']) });
    expect(result).toEqual({ ok: true, branchId: A1 });
  });

  it('rechaza una sucursal ajena pedida en el cuerpo', () => {
    expect(validateAnnouncementScope(actor('GERENTE', A1), { branchId: A2, audience: audiencia('BRANCH', [A2]) }))
      .toMatchObject({ ok: false, code: 'BRANCH_SCOPE' });
  });

  it('rechaza una audiencia que incluye otra sucursal', () => {
    expect(validateAnnouncementScope(actor('SUPERVISOR', A1), { audience: audiencia('BRANCH', [A1, A2]) }))
      .toMatchObject({ ok: false, code: 'BRANCH_SCOPE' });
    expect(validateAnnouncementScope(actor('SUPERVISOR', A1), { audience: audiencia('BRANCH', [A1]) }))
      .toEqual({ ok: true, branchId: A1 });
  });

  it('sin sucursal asignada no publica nada (fail-closed)', () => {
    expect(validateAnnouncementScope(actor('GERENTE', null), { audience: audiencia('COMPANY') }))
      .toMatchObject({ ok: false, code: 'BRANCH_SCOPE' });
    expect(validateAnnouncementScope(actor('SUPERVISOR', null), { audience: audiencia('DEPARTMENT', ['COCINA']) }))
      .toMatchObject({ ok: false, code: 'BRANCH_SCOPE' });
  });

  it('exige destinatarios en audiencias nominales', () => {
    for (const tipo of ['INDIVIDUAL', 'DEPARTMENT'] as const) {
      expect(validateAnnouncementScope(actor('GERENTE', A1), { audience: audiencia(tipo, []) }))
        .toMatchObject({ ok: false, code: 'AUDIENCE_REQUIRED' });
    }
  });
});

describe('QSR-17: roles sin mando y audiencias inválidas', () => {
  it('EMPLEADO, READONLY y rol desconocido no publican', () => {
    for (const role of ['EMPLEADO', 'READONLY', 'DESCONOCIDO', '']) {
      expect(validateAnnouncementScope(actor(role, A1), { audience: audiencia('COMPANY') }))
        .toMatchObject({ ok: false, code: 'INSUFFICIENT_ROLE' });
    }
  });

  it('una audiencia desconocida no se publica', () => {
    expect(validateAnnouncementScope(actor('ADMIN'), { audience: audiencia('SEGMENT' as never, ['x']) }))
      .toMatchObject({ ok: false, code: 'INVALID_AUDIENCE' });
  });
});

describe('QSR-17: la transición no acepta estado, autor ni métricas del cliente', () => {
  it('sólo se editan contenido, fijado y canales', () => {
    const editable = pickEditableCommunicationFields({
      title: 'Nuevo título',
      content: 'Nuevo contenido',
      isPinned: true,
      deliveredVia: ['IN_APP'],
      status: 'SENT',
      sentAt: '2026-01-01T00:00:00Z',
      createdBy: 'otro',
      companyId: 'company-b',
      branchId: 'branch-a2',
      targetType: 'COMPANY',
      targetIds: ['x'],
      readCount: 99,
      totalRecipients: 99,
    });
    expect(editable).toEqual({
      title: 'Nuevo título',
      content: 'Nuevo contenido',
      isPinned: true,
      deliveredVia: ['IN_APP'],
    });
  });
});
