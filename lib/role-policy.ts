export const VIEW_ROLES = "view_role_permissions";
export const MANAGE_ROLES = "manage_role_permissions";
export const roleReadAccess = { permissions: [VIEW_ROLES, MANAGE_ROLES] };
export const roleWriteAccess = { permissions: [MANAGE_ROLES] };
export const PAUSE = "task_pause";
export const APPROVE_PAUSE = "task_pause_approve";
export const APPROVE_RESUME = "task_resume_approve";

export const policyPermissions = [
  { id: MANAGE_ROLES, name: "Manage roles and permissions", description: "Create, edit and delete roles, permissions and access rules." },
  { id: PAUSE, name: "Pause assigned tasks", description: "Pause a running task assigned to you, including automatic pauses." },
  { id: APPROVE_PAUSE, name: "Approve pauses", description: "Read pause history and approve other users' pause requests." },
  { id: APPROVE_RESUME, name: "Approve resumes", description: "Read pause history and approve other users' resume requests." },
];

type Actor = { role?: string | null; permissions?: readonly string[] };
export function permits(actor: Actor | null, permission: string) {
  return actor?.role === "admin" || !!actor?.permissions?.includes(permission);
}

export function validPauseLimit(value: unknown) {
  return value === null || (typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 2147483647);
}
