import test from "node:test";
import assert from "node:assert/strict";
import { approvalPage, approvalRows, focusedApproval, type ApprovalRow } from "../lib/task-approvals";

test("pending requests are FIFO, followed by most recently approved first", () => {
  const at = (n: number) => new Date(n * 1000).toISOString();
  const approval = { by: "admin", at: at(3), name: "Reviewer", note: "Approved" };
  const task = { id: "a", name: "A", assignedTo: { id: "agent" }, status: "paused" };
  const pause = { reason: "Break", timestamp: at(1), approvalRequired: true };
  const rows = approvalRows([
    { ...task, pauseReasons: [{ ...pause, approval, resumeRequest: { at: at(6), by: "agent" } }] },
    { ...task, id: "b", pauseReasons: [{ ...pause, timestamp: at(5) }] },
    { ...task, id: "c", pauseReasons: [{ ...pause, approvalRequired: false }] },
    { ...task, id: "d", pauseReasons: [{ ...pause, reason: "__START__" }] },
    { ...task, id: "e", pauseReasons: [{ ...pause, approval: { ...approval, at: at(7) } }] },
  ], { id: "reviewer", role: "qc", permissions: ["task_resume_approve"] });
  assert.deepEqual(rows.map(row => [row.taskId, row.kind, row.approved, row.canReview]), [
    ["b", "Pause", false, false], ["a", "Resume", false, true],
    ["e", "Pause", true, false], ["a", "Pause", true, false],
  ]);
});

test("notification links identify the right cycle and request type", () => {
  const approval = { by: "a", name: "A", note: "ok", at: "2026-01-01T12:00:00Z" };
  const rows = approvalRows([{ id: "t", name: "Task", status: "paused", assignedTo: null,
    pauseReasons: ["01", "02"].map(id => ({ id, reason: "Break", timestamp: `2026-01-${id}T11:00:00Z`,
      approval, approvalRequired: true, resumeRequest: { by: "b", at: `2026-01-${id}T13:00:00Z`, approval } })) }],
    { id: "admin", role: "admin" });
  const focus = { focusTaskId: "t", focusKind: "Resume" };
  assert.equal(focusedApproval(rows, { ...focus, pauseId: "02" })?.kind, "Resume");
  assert.equal(focusedApproval(rows, { ...focus, pauseId: "02" })?.entry.id, "02");
  assert.equal(focusedApproval(rows, { ...focus, notifiedAt: "2026-01-01T13:00:01Z" })?.entry.id, "01");
  assert.equal(focusedApproval(rows, { ...focus, pauseId: "missing" }), undefined);
});

test("approval search, filters, counts and notification paging use the entire queue", () => {
  const rows: ApprovalRow[] = Array.from({ length: 31 }, (_, i) => ({
    taskId: String(i), name: "Audit " + i, agent: i % 2 ? "Sara" : "Mina",
    clientName: i < 20 ? "North" : "South", kind: i % 2 ? "Pause" : "Resume",
    approved: i >= 25, canReview: i < 25, submitted: "2026-01-01",
    entry: { id: "id" + i, timestamp: "2026-01-01", reason: i % 3 ? "Mail Banned" : "Site Banned", agentNote: "Review account" },
  }));
  const query = (input: string) => approvalPage(rows, new URLSearchParams(input));
  const last = query("page=900&pageSize=10");
  assert.equal(last.page, 4);
  assert.equal(last.items.length, 1);
  assert.equal(last.total, 31);
  assert.equal(query("pageSize=25&page=2").items.length, 6);
  assert.equal(query("pageSize=50").pages, 1);
  assert.deepEqual(last.clients, ["North", "South"]);
  assert.deepEqual(last.reasons, ["Mail Banned", "Site Banned"]);
  const combined = query("clientName=South&agent=Sara&reason=Site+Banned&kind=Pause&reviewStatus=approved&q=AUDIT+account");
  assert.deepEqual(combined.items.map(r => r.taskId), ["27"]);
  assert.equal(combined.pending, 1);
  assert.equal(combined.approved, 1);
  assert.equal(query("q=mInA+south+resume&reviewStatus=pending").total, 3);
  assert.equal(query("q=nothing").total, 0);
  const focus = query("focusTaskId=22&focusKind=Resume&pauseId=id22");
  assert.equal(focus.page, 3);
  assert.equal(focus.focusIndex, 2);
  assert.equal(focus.items[focus.focusIndex].taskId, "22");
});
