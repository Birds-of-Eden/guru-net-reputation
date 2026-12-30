import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { relaxPause, timerPolicy, displayTask, type TimerRecord } from "../lib/task-pause";

const load = createRequire(__filename);
function stub(path: string, exports: unknown) {
  const id = load.resolve(path);
  load.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

const agent = { id: "agent", role: "agent", permissions: [] as string[] };
let actor: { id: string; role: string; permissions?: string[] } = agent;
process.env.PAUSED_TASKS_PER_CLIENT = "";
const task = {
  assignedTo: { role: { role_field_05: true } },
  name: "Test", assignedToId: agent.id, clientId: "client-1", assignment: null, status: "pending",
  updatedAt: new Date(), pauseReasons: [] as TimerRecord[],
};
const notifications: { taskId: string; userId: string }[] = [];
type Notification = typeof notifications[number];
const tx = {
  $queryRaw: () => [],

  task: {
    findMany: () => [{ status: "overdue", pauseReasons: [{ reason: "Legacy pause" }] }],
    findFirst: () => structuredClone(task),
    updateMany: ({ data }: { data: Partial<typeof task> }) => {
      Object.assign(task, data);
      return { count: 1 };
    },
  },
  user: { findMany: () => [{ id: "admin" }, { id: "manager" }] },
  activityLog: { create: () => null },
  notification: {
    createMany: ({ data }: { data: Notification[] }) => notifications.push(...data),
    create: ({ data }: { data: Notification }) => notifications.push(data),
  },
};
stub("../lib/prisma", { __esModule: true, default: {
  assignment: { findMany: () => [] },
  notification: {
    count: () => 1,
    findMany: () => [{
      id: 1, notification_field_01: "pause-1", message: "Resume approval needed - Test", taskId: "task-1", task: { clientId: "client-1", client: { name: "Zisan BZS" } },
    }, {
      id: 2, message: "Pause approval needed - Test", taskId: "task-2", createdAt: new Date(0),
    }, {
      id: 3, message: "Updated task", taskId: "task-3", task: { clientId: "client-1" },
    }],
  },
  task: {
    findMany: ({ where, select }: { where: { dueDate?: unknown; AND: unknown[]; OR?: unknown[]; status?: { in: string[] } }; select: { pauseReasons?: boolean } }) => {
      if ("pauseReasons" in where) {
        const paused = { status: "paused", name: "Task", assignedTo: null };
        const event = { reason: "Break", approvalRequired: true };
        return [
          { ...paused, id: "first", client: { name: "Client A" }, pauseReasons: [{ ...event, timestamp: "2026-12-01" }] },
          { ...paused, id: "second", assignment: { client: { name: "Client B" } }, pauseReasons: [{ ...event, timestamp: "2026-12-02" }] },
        ];
      }
      if (where.OR) {
        assert.equal(select.pauseReasons, true);
        return ["pending", "paused", "in_progress", "completed"].map((status, index) => ({
          id: String(index), name: "Site Task -17", status,
          pauseReasons: index ? [{ reason: "Rest Break", agentNote: "Private" }] : [],
        }));
      }
      assert.match(JSON.stringify(where.AND), /client-1/);
      const current = { id: "current", status: "paused", pauseReasons: [{ approvalRequired: true, reason: "Rest Break" }] };
      if (where.dueDate) return [current, { id: "done", status: "completed" }];
      assert.ok(where.status?.in.includes("paused"));
      return [current, { id: "legacy", status: "in_progress", pauseReasons: [{ reason: "Mail Banned" }] },
        { id: "running", status: "in_progress", pauseReasons: [{ reason: "__START__" }] }];
    },
  },
  $transaction: (callback: (db: typeof tx) => unknown) => callback(tx),
} });
stub("../lib/getAuthUser", { getAuthUser: () => actor });
const { POST } = load("../app/api/tasks/[id]/pause/route");
async function send(body: object, status = 200) {
  const response = await POST(new Request("http://localhost", {
    method: "POST", body: JSON.stringify(body),
  }), { params: Promise.resolve({ id: "task-1" }) });
  assert.equal(response.status, status, await response.text());
}

test("pause approval and separate resume history", async () => {
  actor = { ...agent, id: "another-agent" };
  await send({ reason: "__START__" }, 403);
  await send({ reason: "Break", note: "Pause" }, 403);
  actor = agent;
  await send({ reason: "__START__" });
  await send({ reason: "Rest Break", note: "   " }, 400);
  await send({ reason: "Rest Break", note: "  Taking a short break  " });
  assert.equal((notifications[0] as Notification & { notification_field_01: string }).notification_field_01, task.pauseReasons[1].id);
  assert.equal(task.pauseReasons[1].agentNote, "Taking a short break");
  await send({ reason: "Rest Break" }, 409);
  assert.equal(task.status, "paused");
  assert.deepEqual(notifications.map(n => n.userId), ["admin", "manager"]);
  assert.ok(notifications.every(n => n.taskId === "task-1"));
  const approval = { action: "approve", pauseId: task.pauseReasons[1].id, note: "a".repeat(250) };
  await send(approval, 403);
  await send({ reason: "__RESUME__" }, 409);
  await send({ reason: "__START__" }, 409);
  actor = { id: "manager", role: "manager" };
  await send(approval, 403);
  actor = { id: "manager", role: "manager", permissions: ["task_pause_approve"] };
  await send({ ...approval, note: " " + "a".repeat(249) }, 400);
  await send(approval);
  await send(approval, 409);
  assert.equal(task.status, "paused");
  assert.equal(notifications.at(-1)?.userId, agent.id);
  actor = agent;
  await send({ reason: "__RESUME__" }, 409);
  await send({ reason: "__START__" }, 409);
  const request = { action: "requestResume", pauseId: approval.pauseId };
  const resumeApproval = { ...approval, action: "approveResume", note: "r".repeat(250) };
  await send({ ...request, pauseId: "stale" }, 409);
  await send(request);
  assert.deepEqual(notifications.slice(-2).map(n => n.userId), ["admin", "manager"]);
  await send(request, 409);
  await send(resumeApproval, 403);
  actor = { id: "qc", role: "qc", permissions: ["task_pause_approve"] };
  await send(resumeApproval, 403);
  actor = agent;
  await send({ reason: "__RESUME__" }, 409);
  actor = { id: "admin", role: "admin" };
  await send({ ...resumeApproval, note: "r".repeat(249) }, 400);
  await send(resumeApproval);
  await send(resumeApproval, 409);
  assert.equal(task.status, "paused");
  assert.equal(task.pauseReasons[1].resumeRequest?.approval?.note, resumeApproval.note);
  assert.equal(task.pauseReasons[1].resumeRequest?.approval?.by, "admin");
  assert.equal(notifications.at(-1)?.userId, agent.id);
  actor = agent;
  process.env.PAUSED_TASKS_PER_CLIENT = "0";
  await send({ reason: "__RESUME__" });
  await send({ reason: "__AUTO_PAUSE___OFFLINE" }, 409);
  await send({ reason: "Break", note: "Pause" }, 409);
  process.env.PAUSED_TASKS_PER_CLIENT = "1";
  await send({ reason: "__AUTO_PAUSE___OFFLINE" }, 409);
  await send({ reason: "Break", note: "Pause" }, 409);
  process.env.PAUSED_TASKS_PER_CLIENT = "2";
  assert.equal(task.status, "in_progress");
  await send({ reason: "Another break", note: "Second break" });
  actor = { id: "admin", role: "admin" };
  await send(approval, 409);
  await send({ ...approval, pauseId: task.pauseReasons[3].id, note: "b".repeat(250) });
  const [, first, resume, second] = task.pauseReasons;
  assert.equal(first.approval?.note, approval.note);
  assert.equal(first.approval?.by, "manager");
  assert.equal(first.resumedAt, resume.timestamp);
  assert.equal(resume.reason, "__RESUME__");
  assert.equal(second.approval?.by, "admin");
  assert.equal(second.resumedAt, undefined);
  assert.equal(second.resumeRequest, undefined);
  actor = agent;
  await send({ reason: "__RESUME__" }, 409);
});

test("legacy paused timers use the last event without overriding completed tasks", () => {
  const legacy = { status: "in_progress", pauseReasons: [{ reason: "Rest Break" }] };
  assert.equal(displayTask(legacy).status, "paused");
  assert.equal(displayTask({ ...legacy, status: "completed" }).status, "completed");
  legacy.pauseReasons.push({ reason: "__START__" });
  assert.equal(displayTask(legacy).status, "in_progress");
});

test("review notifications target the matching client and task for each reviewer", async () => {
  const { GET } = load("../app/api/notifications/route");
  for (const role of ["admin", "manager", "agent", "qc"]) {
    actor = { id: role, role };
    const response = await GET(new Request("http://localhost/api/notifications"));
    const { notifications } = await response.json();
    if (role === "admin") {
      assert.equal(notifications[0].targetPath, "/admin/tasks?tab=approvals&taskId=task-1&kind=Resume&pauseId=pause-1");
      assert.equal(notifications[1].targetPath, "/admin/tasks?tab=approvals&taskId=task-2&kind=Pause&notifiedAt=1970-01-01T00%3A00%3A00.000Z");
      assert.equal(notifications[2].targetPath, "/admin/tasks?clientId=client-1&taskId=task-3");
      continue;
    }
    assert.equal(notifications[0].targetPath,
      `/${role}/tasks?clientId=client-1&clientName=Zisan+BZS&taskId=task-1`);
  }
});

test("review modal includes active pauses beyond the date filter without duplicating tasks", async () => {
  actor = { id: "admin", role: "admin" };
  const { GET } = load("../app/api/tasks/route");
  const response = await GET(new Request("http://localhost/api/tasks?clientId=client-1&includePaused=1&startDate=2026-12-29&endDate=2026-12-29"));
  assert.equal(response.status, 200);
  const rows = await response.json();
  assert.deepEqual(rows.map((row: typeof task & { id: string }) => [row.id, row.status]), [
    ["current", "paused"], ["done", "completed"], ["legacy", "paused"],
  ]);
});

test("distribution distinguishes active and legacy pauses without returning notes", async () => {
  const { GET } = load("../app/api/tasks/client/[clientId]/all/route");
  const response = await GET(new Request("http://localhost/api/tasks/client/client-1/all"), {
    params: Promise.resolve({ clientId: "client-1" }),
  });
  assert.equal(response.status, 200);
  const rows = await response.json();
  assert.deepEqual(rows.map((row: typeof task) => row.status), ["pending", "paused", "paused", "completed"]);
  assert.ok(rows.every((row: typeof task) => !("pauseReasons" in row)));
});

test("delegated reviewers see only their approval actions", async () => {
  const { GET } = load("../app/api/tasks/route");
  for (const [permissions, visible, actionable] of [
    [[], false, false],
    [["task_resume_approve"], true, false],
    [["task_pause_approve"], true, true],
  ] as const) {
    actor = { id: "reviewer", role: "qc", permissions: [...permissions] };
    const response = await GET(new Request("http://localhost/api/tasks?clientId=client-1&startDate=2026-12-29&endDate=2026-12-29"));
    const [row] = await response.json();
    assert.equal("pauseReasons" in row, visible);
    assert.equal(Boolean(row.canReview), actionable);
  }
});

test("legacy pauses stay exempt and old disabled roles require both approvals on new pauses", async () => {
  actor = agent;
  process.env.PAUSED_TASKS_PER_CLIENT = "2";
  task.status = "paused";
  task.pauseReasons = [{ id: "old", reason: "Site Banned", timestamp: new Date().toISOString(), pausedBy: agent.id }];
  task.assignedTo.role.role_field_05 = false;
  const sent = notifications.length;
  await send({ reason: "__RESUME__" });
  assert.equal(task.status, "in_progress");
  assert.ok(task.pauseReasons[0].resumedAt);
  assert.equal(task.pauseReasons[0].approval, undefined);
  await send({ reason: "Break", note: "Taking a break" });
  assert.equal(task.status, "paused");
  assert.equal(notifications.length, sent + 2);
  assert.equal(task.pauseReasons.at(-1)?.pauseApprovalRequired, true);
  assert.equal(task.pauseReasons.at(-1)?.resumeApprovalRequired, true);
  await send({ reason: "__RESUME__" }, 409);
  task.assignedTo.role.role_field_05 = true;
  process.env.PAUSED_TASKS_PER_CLIENT = "";
});

test("each gate can only relax within a pause", () => {
  for (const pause of [true, false]) for (const resume of [true, false]) {
    const event = { timestamp: "now", reason: "break", approvalRequired: true };
    relaxPause(event, pause, resume);
    relaxPause(event, true, true);
    assert.deepEqual(timerPolicy(null, event), { approvalRequired: pause, resumeApprovalRequired: resume });
  }
});

test("existing pause snapshots retain independent approval requirements", async () => {
  process.env.PAUSED_TASKS_PER_CLIENT = "";
  for (const pause of [false, true]) for (const resume of [false, true]) {
    actor = agent;
    task.status = "paused";
    task.pauseReasons = [{ id: "snapshot", timestamp: new Date().toISOString(), reason: "Break",
      pauseApprovalRequired: pause, resumeApprovalRequired: resume }];
    const body = { pauseId: task.pauseReasons[0].id, note: "x".repeat(250) };
    if (pause) {
      await send({ reason: "__RESUME__" }, 409);
      actor = { id: "admin", role: "admin" };
      await send({ ...body, action: "approve" });
      actor = agent;
    }
    if (resume) {
      await send({ reason: "__RESUME__" }, 409);
      await send({ ...body, action: "requestResume" });
      actor = { id: "admin", role: "admin" };
      await send({ ...body, action: "approveResume" });
      actor = agent;
    }
    await send({ reason: "__RESUME__" });
  }
});

test("server limit supports unlimited, disabled, numeric and fallback values", async () => {
  const { pausedTasksPerClient } = await import("../lib/pause-limit");
  assert.equal(pausedTasksPerClient(" "), null);
  assert.equal(pausedTasksPerClient("0"), 0);
  assert.equal(pausedTasksPerClient("12"), 12);
  for (const raw of ["-1", "1.2", "bad"]) assert.equal(pausedTasksPerClient(raw), 5);
});

test("pending requests are oldest first across clients", async () => {
  const { GET } = load("../app/api/tasks/route");
  const queue = () => GET(new Request("http://localhost/api/tasks?approvalsOnly=1"));
  actor = { id: "reviewer", role: "manager", permissions: ["task_pause_approve"] };
  assert.equal((await queue()).status, 403);
  actor = { id: "admin", role: "admin" };
  const response = await queue();
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).map((row: { clientName: string }) => row.clientName), ["Client A", "Client B"]);
});
