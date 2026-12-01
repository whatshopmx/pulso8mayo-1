import { describe, expect, it } from 'vitest';
import { assignmentGroup, normalizeAssignment } from '@/lib/workflows/assignment-state';

const now = new Date('2026-12-02T05:59:00Z'); // 1 diciembre, 23:59 CDMX
const make = (status: string, dueDate: string | null, isOverdue = false) => ({ status, dueDate, isOverdue });
describe('estado canónico de asignaciones', () => {
  it('recupera un OVERDUE heredado con booleano false', () => {
    expect(assignmentGroup(make('OVERDUE', '2026-11-29T12:00:00Z'), now)).toBe('overdue');
  });
  it.each(['PENDING', 'NOTIFIED', 'STARTED'])('clasifica %s vencida una sola vez', (status) => {
    const result = normalizeAssignment(make(status, '2026-12-02T05:58:00Z'), now);
    expect(result.isOverdue).toBe(true);
    expect(assignmentGroup(result, now)).toBe('overdue');
  });
  it('vence al alcanzar dueDate y no antes', () => {
    expect(assignmentGroup(make('PENDING', now.toISOString()), now)).toBe('overdue');
    expect(assignmentGroup(make('PENDING', '2026-12-02T06:00:00Z'), now)).toBe('pending');
  });
  it('una completada jamás es vencida activa aunque tenga flag heredado', () => {
    expect(normalizeAssignment(make('COMPLETED', '2026-11-01T00:00:00Z', true), now).isOverdue).toBe(false);
    expect(assignmentGroup(make('COMPLETED', '2026-11-01T00:00:00Z', true), now)).toBe('completed');
  });
  it('no interpreta una fecha ausente o inválida como vencida', () => {
    expect(assignmentGroup(make('NOTIFIED', null), now)).toBe('pending');
    expect(assignmentGroup(make('STARTED', 'invalid'), now)).toBe('started');
  });
  it('los grupos cubren todos los registros sin depender de timezone del proceso', () => {
    const rows = [make('COMPLETED', null), make('STARTED', null), make('PENDING', null), make('NOTIFIED', null), make('OVERDUE', null)];
    expect(rows.map(row => assignmentGroup(row, now))).toEqual(['completed', 'started', 'pending', 'pending', 'overdue']);
    expect(normalizeAssignment(normalizeAssignment(rows[4], now), now)).toEqual(normalizeAssignment(rows[4], now));
  });
});
