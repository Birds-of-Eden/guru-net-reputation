import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";

test("role edits and concurrent pause limits on local PostgreSQL", {
  skip: process.env.TEST_ROLE_POLICY !== "1",
}, async () => {
  const db = new PrismaClient();
  assert.ok(["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL!).hostname));
  const load = createRequire(__filename);
  function stub(path: string, exports: unknown) {
    const id = load.resolve(path);
    load.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
  }
  const id = randomUUID();
  const tasks = Array.from({ length: 7 }, () => randomUUID());
  const actor = { id, role: "test", permissions: ["view_role_permissions"] };
  stub("../lib/getAuthUser", { getAuthUser: () => actor });
  // Keep all notifications and activity logs out of the development database.
  stub("../lib/prisma", { __esModule: true, default: {
    $transaction: (fn: (tx: unknown) => Promise<unknown>) => db.$transaction(tx => fn({
      ...tx, $queryRaw: tx.$queryRaw.bind(tx),
      user: tx.user, role: tx.role, rolePermission: tx.rolePermission, permission: tx.permission, task: tx.task,
      notification: { createMany: () => null }, activityLog: { create: () => null },
    })),
  } });
  const { PUT } = load("../app/api/roles/permissions/route");
  const { POST } = load("../app/api/tasks/[id]/pause/route");
  const request = (body: unknown) => new Request("http://localhost", { method: "POST", body: JSON.stringify(body) });
  const edit = (pauseLimit: unknown) => PUT(request({
    roleId: id, permissions: ["task_pause"], pauseLimit, approvalRequired: false, previous: { permissions: [], pauseLimit: null },
  }));
  try {
    await db.role.create({ data: { id, name: id } });
    await db.user.create({ data: { id, email: id + "@example.invalid", emailVerified: false, roleId: id } });
    await db.task.createMany({ data: tasks.slice(0, 2).map(taskId => ({
      id: taskId, assignedToId: id, name: "Test timer", status: "in_progress" as const,
    })) });
    assert.equal((await edit(1)).status, 403);
    actor.permissions = ["manage_role_permissions"];
    for (const limit of [-1, 0.5, "1", 2147483648]) assert.equal((await edit(limit)).status, 400);
    assert.equal((await edit(1)).status, 200);
    assert.equal((await edit(2)).status, 409);
    const saved = await db.role.findUniqueOrThrow({ where: { id } });
    assert.equal(saved.role_field_05, false);
    actor.permissions = ["task_pause"];
    const replies = await Promise.all(tasks.slice(0, 2).map(taskId => POST(request({ reason: "Break", note: "Pause" }),
      { params: Promise.resolve({ id: taskId }) })));
    assert.deepEqual(replies.map(r => r.status).sort(), [200, 409]);
    assert.equal(await db.task.count({ where: { assignedToId: id, status: "paused" } }), 1);
    const paused = tasks[replies.findIndex(r => r.status === 200)];
    const resumed = await POST(request({ reason: "__RESUME__" }), { params: Promise.resolve({ id: paused }) });
    assert.equal(resumed.status, 200);
    assert.equal((await resumed.json()).status, "in_progress");

    // Five across all clients blocks both new starts and pauses, even with approval off.
    const timer = (index: number, reason: string) => POST(request({ reason, note: "Break" }),
      { params: Promise.resolve({ id: tasks[index] }) });
    await db.role.update({ where: { id }, data: { role_field_03: 5 } });
    await db.task.createMany({ data: tasks.slice(2).map((taskId, index) => ({
      id: taskId, assignedToId: id, name: "Additional timer",
      status: index === 4 ? "pending" as const : "in_progress" as const,
    })) });
    for (let i = 0; i < 5; i++) assert.equal((await timer(i, "Break")).status, 200);
    const blocked = await timer(6, "__START__");
    assert.equal(blocked.status, 409);
    assert.match((await blocked.json()).message, /5\/5/);
    assert.equal((await timer(5, "Break")).status, 409);
    assert.equal((await timer(5, "__AUTO_PAUSE___OFFLINE")).status, 409);
    assert.equal((await db.task.findUniqueOrThrow({ where: { id: tasks[6] } })).status, "pending");
    assert.equal((await timer(0, "__RESUME__")).status, 200);
    assert.equal((await timer(6, "__START__")).status, 200);

    // A reduced limit must still allow people to work through the existing backlog.
    await db.role.update({ where: { id }, data: { role_field_03: 2 } });
    assert.equal((await timer(5, "__START__")).status, 409);
    assert.equal((await timer(1, "__RESUME__")).status, 200);
    await db.role.update({ where: { id }, data: { role_field_03: 0 } });
    assert.equal((await timer(5, "__START__")).status, 200);
    assert.equal((await timer(5, "Break")).status, 409);
  } finally {
    await db.task.deleteMany({ where: { id: { in: tasks } } });
    await db.user.deleteMany({ where: { id } });
    await db.rolePermission.deleteMany({ where: { roleId: id } });
    await db.role.deleteMany({ where: { id } });
    await db.$disconnect();
  }
});
