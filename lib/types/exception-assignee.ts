/** Minimal, tenant-scoped identity used for exception delegation. */
export interface ExceptionAssignee {
  id: string;
  name: string | null;
  role: string;
  branchId: string | null;
  branchName: string | null;
}
