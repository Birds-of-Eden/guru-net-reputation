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
  approval?: TimerApproval;
  resumeRequest?: { by: string; at: string; approval?: TimerApproval };
};

// Read the assignee's current policy even for pauses recorded before a role change.
export const approvalRole = { select: { role_field_05: true } } as const;

export function requiresPauseApproval(user?: { role?: { role_field_05: boolean | null } | null } | null) {
  return user?.role?.role_field_05 !== false;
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
