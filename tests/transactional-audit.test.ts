import assert from "node:assert/strict";
import test from "node:test";
import { auditedWrite, withCommittedAudit, withoutAudit } from "../lib/audit/server";
import { realtime } from "../lib/realtime/server";

function fixture() {
  const rows: Array<{ entityId: string; action: string; details: unknown }> = [];
  const base = {
    activityLog: {
      async createMany({ data }: { data: typeof rows }) {
        rows.push(...data);
      },
    },
  };
  const create = (id: string, transaction: unknown = { kind: "itx" }) => {
    const data = { id, name: "Test user", passwordHash: "never-in-a-log" };
    return auditedWrite(base, {
      model: "User", operation: "create", args: { data },
      __internalParams: { transaction },
      query: async () => data,
    });
  };
  return { rows, create };
}

test("audit waits for commit, preserves masking and emits no event for rejected transactions", async t => {
  const { rows, create } = fixture();
  const ping = t.mock.method(realtime, "trigger", async () => {});
  const results = await Promise.allSettled([
    withCommittedAudit(async () => {
      await create("failed");
      throw new Error("commit rejected");
    }),
    withCommittedAudit(async () => {
      await create("saved");
      await withoutAudit(() => create("suppressed"));
      assert.equal(rows.length, 0);
      assert.equal(ping.mock.callCount(), 0);
      return 42;
    }),
  ]);
  assert.equal(results[0].status, "rejected");
  assert.deepEqual(results[1], { status: "fulfilled", value: 42 });
  assert.deepEqual(rows.map(row => [row.entityId, row.action]), [["saved", "create"]]);
  assert.doesNotMatch(JSON.stringify(rows), /never-in-a-log/);
  assert.equal(ping.mock.callCount(), 1);
});

test("inner commit survives outer rollback and rejected batches publish nothing", async t => {
  const { rows, create } = fixture();
  const ping = t.mock.method(realtime, "trigger", async () => {});
  await assert.rejects(withCommittedAudit(async () => {
    await create("outer");
    await withCommittedAudit(() => create("inner"));
    throw new Error("rollback");
  }), /rollback/);
  await assert.rejects(withCommittedAudit(async () => {
    await Promise.all(["one", "two"].map(id => create(id, { kind: "batch" })));
    throw new Error("batch rejected");
  }), /batch rejected/);
  assert.deepEqual(rows.map(row => row.entityId), ["inner"]);
  assert.equal(ping.mock.callCount(), 1);
});

