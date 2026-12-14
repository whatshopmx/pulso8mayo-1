import { z } from "zod";
import { v5 as uuidV5 } from "uuid";

export const BRANCH_AUDIT_FIELDS = ["name", "code", "address", "timezone", "imssRegistroPatronal",
  "operatingHours", "location", "managerId", "ownershipType", "franchiseeUserId", "active"] as const;
export type BranchAuditAction = "CREATE" | "UPDATE" | "DEACTIVATE";
const uuid = z.string().uuid().transform(value => value.toLowerCase());
const days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const publicScalar = (value: unknown) => value === null || ["string", "number", "boolean"].includes(typeof value) ? value : null;
function publicObject(value: unknown, fields: readonly string[]): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  return Object.fromEntries(fields.filter(field => Object.hasOwn(source, field)).map(field => {
    return [field, publicScalar(source[field])];
  }));
}
/** Only editable business fields; never spread database rows or nested arbitrary JSON into history. */
export function branchAuditSnapshot(row: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(BRANCH_AUDIT_FIELDS.map(field => {
    if (field === "location") return [field, publicObject(row.location, ["latitude", "longitude"])];
    if (field === "operatingHours") {
      const hours = row.operatingHours;
      if (!hours || typeof hours !== "object" || Array.isArray(hours)) return [field, null];
      return [field, Object.fromEntries(days.filter(day => Object.hasOwn(hours, day))
        .map(day => [day, publicObject((hours as Record<string, unknown>)[day], ["open", "close", "isOpen"])]))];
    }
    return [field, publicScalar(row[field])];
  }));
}
export function branchAuditKey(branchId: string, action: BranchAuditAction): string {
  return `branch:${uuid.parse(branchId)}:${z.enum(["CREATE", "UPDATE", "DEACTIVATE"]).parse(action)}`;
}
/** Same request in one company identifies the same branch; another company has a different namespace. */
export function branchCreationId(companyId: string, requestId: string): string {
  return uuidV5(uuid.parse(requestId), uuid.parse(companyId));
}
export function sameBranchAuditSnapshot(left: Record<string, unknown>, right: Record<string, unknown>): boolean {
  return JSON.stringify(branchAuditSnapshot(left)) === JSON.stringify(branchAuditSnapshot(right));
}
