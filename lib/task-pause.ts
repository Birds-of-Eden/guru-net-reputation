export type TimerApproval = { by: string; name: string; at: string; note: string };

export type TimerRecord = {
  id?: string;
  timestamp: string;
  reason: string;
  pausedBy?: string;
  agentName?: string;
  resumedAt?: string;
  durationInSeconds?: number;
  agentNote?: string;
  /** Approval policy captured when this pause began. */
  pauseApprovalRequired?: boolean;
  resumeApprovalRequired?: boolean;
  approvalRequired?: boolean;
  approval?: TimerApproval;
  resumeRequest?: { by: string; at: string; approval?: TimerApproval };
};

// Temporarily enforce both approvals for new pauses across all roles.
export const allowRoleApprovalSettings = false;

export const approvalRole = { select: { role_field_05: true, role_field_04: true } } as const;

type PolicyRole = { role_field_05: boolean | null; role_field_04?: number | null };

// Field 05 controls pause. Null in field 04 inherits the legacy combined setting.
export function timerPolicy(user?: { role?: PolicyRole | null } | null, pause?: TimerRecord) {
  const role = allowRoleApprovalSettings ? user?.role : undefined;
  const pauseEnabled = role?.role_field_05 !== false;
  const resumeEnabled = role?.role_field_04 == null ? pauseEnabled : role.role_field_04 === 1;
  const legacy = pause?.approvalRequired === true;
  return {
    approvalRequired: pauseEnabled && (!pause || (pause.pauseApprovalRequired ?? legacy)),
    resumeApprovalRequired: resumeEnabled && (!pause || (pause.resumeApprovalRequired ?? legacy)),
  };
}

export function relaxPause(event: TimerRecord, pause: boolean, resume: boolean) {
  const old = timerPolicy(null, event);
  event.pauseApprovalRequired = old.approvalRequired && pause;
  event.resumeApprovalRequired = old.resumeApprovalRequired && resume;
}

export function activePause(history: TimerRecord[]) {
  const last = history.at(-1);
  return typeof last?.reason === "string" && last.reason && !last.resumedAt && !["__START__", "__RESUME__"].includes(last.reason)
    ? last : undefined;
}

export function displayTask<T extends { status: string; pauseReasons?: unknown }>(task: T): T {
  // Older timers only recorded the event, leaving the stored status in_progress.
  if (["in_progress", "overdue"].includes(task.status) && Array.isArray(task.pauseReasons) && activePause(task.pauseReasons))
    return { ...task, status: "paused" };
  return task;
}

export const noteLength = (note: string) => Array.from(note.trim()).length;
