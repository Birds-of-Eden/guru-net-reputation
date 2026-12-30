import { activePause, displayTask, timerPolicy, type TimerRecord } from "./task-pause";
import { APPROVE_PAUSE, APPROVE_RESUME, permits } from "./role-policy";

type Reviewer = Parameters<typeof permits>[0] & { id?: string };
type Task = {
  id: string;
  name: string;
  status: string;
  pauseReasons: unknown;
  client?: { name: string } | null;
  assignment?: { client: { name: string } | null } | null;
  assignedTo: { id: string; name?: string | null; role?: { role_field_05: boolean | null; role_field_04?: number | null } | null } | null;
};

export type ApprovalRow = {
  taskId: string;
  name: string;
  clientName?: string;
  agent?: string | null;
  kind: "Pause" | "Resume";
  submitted: string;
  approved: boolean;
  approvedAt?: string;
  canReview: boolean;
  entry: TimerRecord;
};

export function approvalRows(tasks: Task[], actor: Reviewer) {
  const rows: ApprovalRow[] = [];
  for (const task of tasks) {
    if (!Array.isArray(task.pauseReasons)) continue;
    const history = task.pauseReasons as TimerRecord[];
    const active = displayTask(task).status === "paused" ? activePause(history) : undefined;
    const policy = timerPolicy(task.assignedTo, active);
    for (const entry of history) {
      if (!entry?.reason || ["__START__", "__RESUME__"].includes(entry.reason)) continue;
      const resume = entry.resumeRequest;
      const other = actor.id !== task.assignedTo?.id && actor.id !== entry.pausedBy && actor.id !== resume?.by;
      const base = { clientName: task.client?.name ?? task.assignment?.client?.name, taskId: task.id, name: task.name, agent: entry.agentName || task.assignedTo?.name || entry.pausedBy };
      if (entry.approval || (active === entry && policy.approvalRequired && !resume)) {
        rows.push({ ...base, kind: "Pause", submitted: entry.timestamp, approved: !!entry.approval, approvedAt: entry.approval?.at,
          entry: { ...entry, resumeRequest: undefined },
          canReview: !entry.approval && other && permits(actor, APPROVE_PAUSE) });
      }
      if (resume && (resume.approval || (active === entry && policy.resumeApprovalRequired))) {
        rows.push({ ...base, kind: "Resume", submitted: resume.at, approved: !!resume.approval, approvedAt: resume.approval?.at, entry,
          canReview: !resume.approval && other && permits(actor, APPROVE_RESUME) });
      }
    }
  }
  return rows.sort((a, b) => {
    if (a.approved !== b.approved) return a.approved ? 1 : -1;
    const order = a.approved
      ? Date.parse(b.approvedAt ?? b.submitted) - Date.parse(a.approvedAt ?? a.submitted)
      : Date.parse(a.submitted) - Date.parse(b.submitted);
    return order || a.taskId.localeCompare(b.taskId) || b.kind.localeCompare(a.kind);
  });
}

export type ApprovalFocus = {
  focusTaskId?: string | null;
  focusKind?: string | null;
  pauseId?: string | null;
  notifiedAt?: string | null;
};

export function focusedApproval(rows: ApprovalRow[], focus: ApprovalFocus) {
  if (!focus.focusTaskId) return;
  const matches = rows.filter(row => row.taskId === focus.focusTaskId &&
    (!focus.focusKind || row.kind === focus.focusKind));
  if (focus.pauseId) return matches.find(row => (row.entry.id ?? row.entry.timestamp) === focus.pauseId);
  // Older notifications had no pause ID. Match the closest submission of the same kind.
  const time = Date.parse(focus.notifiedAt ?? "");
  if (!Number.isFinite(time)) return matches[0];
  return matches.sort((a, b) => Math.abs(Date.parse(a.submitted) - time) - Math.abs(Date.parse(b.submitted) - time))[0];
}

export function approvalReason(reason: string) {
  return reason.startsWith("__AUTO_PAUSE___")
    ? "Auto pause - " + reason.slice("__AUTO_PAUSE___".length).toLowerCase()
    : reason.trim();
}

export function approvalPage(rows: ApprovalRow[], params: URLSearchParams) {
  const size = Number(params.get("pageSize"));
  const pageSize = [10, 25, 50].includes(size) ? size : 10;
  const terms = (params.get("q") ?? "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  const clients = new Set<string>();
  const agents = new Set<string>();
  const reasons = new Set<string>();
  const client = params.get("clientName");
  const agent = params.get("agent");
  const reason = params.get("reason");
  const kind = params.get("kind");
  const state = params.get("reviewStatus");
  const matched = rows.filter(row => {
    const label = approvalReason(row.entry.reason);
    if (row.clientName) clients.add(row.clientName);
    if (row.agent) agents.add(row.agent);
    if (label) reasons.add(label);
    if ((client && client !== row.clientName) || (agent && agent !== row.agent) ||
        (reason && reason !== label) || (kind && kind !== row.kind)) return false;
    if (!terms.length) return true;
    const text = [row.name, row.taskId, row.agent, row.clientName, label, row.kind,
      row.approved ? "approved" : "pending", row.entry.agentNote].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  });
  const pending = matched.filter(row => !row.approved).length;
  const filtered = state ? matched.filter(row => row.approved === (state === "approved")) : matched;
  const focus = focusedApproval(filtered, {
    focusTaskId: params.get("focusTaskId"), focusKind: params.get("focusKind"),
    pauseId: params.get("pauseId"), notifiedAt: params.get("notifiedAt"),
  });
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const requested = Math.floor(Number(params.get("page"))) || 1;
  const page = focus ? Math.floor(filtered.indexOf(focus) / pageSize) + 1 : Math.min(pages, Math.max(1, requested));
  const start = (page - 1) * pageSize;
  const items = filtered.slice(start, start + pageSize);
  const options = (values: Set<string>) => [...values].sort((a, b) => a.localeCompare(b));
  return {
    items, page, pages, pageSize, total: filtered.length, pending, approved: matched.length - pending,
    focusIndex: focus ? items.indexOf(focus) : -1,
    clients: options(clients), agents: options(agents), reasons: options(reasons),
  };
}

export type ApprovalPage = ReturnType<typeof approvalPage>;
