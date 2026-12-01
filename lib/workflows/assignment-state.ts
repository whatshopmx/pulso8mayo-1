/** Shared by API, seed and client. Stored flags are a cache, not authority. */
export interface AssignmentState {
  status: string;
  dueDate?: Date | string | null;
  isOverdue?: boolean;
}

export type AssignmentGroup = 'pending' | 'started' | 'completed' | 'overdue';

export function isAssignmentOverdue(assignment: AssignmentState, now = new Date()): boolean {
  if (assignment.status === 'COMPLETED') return false;
  if (assignment.status === 'OVERDUE') return true;
  if (!assignment.dueDate) return false;
  const due = new Date(assignment.dueDate).getTime();
  return Number.isFinite(due) && due <= now.getTime();
}

export function assignmentGroup(assignment: AssignmentState, now = new Date()): AssignmentGroup {
  if (assignment.status === 'COMPLETED') return 'completed';
  if (isAssignmentOverdue(assignment, now)) return 'overdue';
  return assignment.status === 'STARTED' ? 'started' : 'pending';
}

export function normalizeAssignment<T extends AssignmentState>(assignment: T, now = new Date()) {
  return { ...assignment, isOverdue: isAssignmentOverdue(assignment, now) };
}
