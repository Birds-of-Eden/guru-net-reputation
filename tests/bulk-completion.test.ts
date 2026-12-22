import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { completionRows, rowErrors } from "../lib/bulk-completion";
import { defaultInterval, importSiteLinks } from "../lib/template-site-import";
import { resolvePostingCycle, totalPostingCopies } from "../lib/posting-cycle";

const updatedAt = "2026-01-01T00:00:00.000Z";
const tasks = [
  { id: "a", name: "YouTube Task", updatedAt },
  { id: "b", name: "Jimdo", updatedAt },
];
const links = "LINK\tUSERNAME\tEMAIL\tPASSWORD\nhttps://youtube.com/@test\ttest\ttest@example.com\t pass \nhttps://test.jimdosite.com/";
const rows = completionRows(links, tasks, "client@example.com");

test("sheet columns retain credentials and task revisions for review", () => {
  assert.deepEqual(rows.map(r => r.taskId), ["a", "b"]);
  assert.equal(rows[0].password, " pass ");
  assert.equal(rows[0].email, "test@example.com");
  assert.equal(rows[0].updatedAt, updatedAt);
  assert.equal(rows[1].email, "client@example.com");
  assert.deepEqual(rowErrors(rows), ["", ""]);
  assert.equal(completionRows("https://youtube.com/@test", [...tasks, {...tasks[0], id:"c"}], "")[0].taskId, "");
  assert.equal(completionRows("https://rebrand.ly/test", tasks, "")[0].taskId, "");
  assert.ok(rowErrors([rows[0], {...rows[0]}]).every(Boolean));
});

test("template defaults preserve disabled sites, alternate months and posting limits", () => {
  const sites = importSiteLinks("https://youtube.com https://pinterest.com https://justpaste.it https://sites.google.com https://tumblr.com https://example.mystrikingly.com", "social_site", []).rows;
  assert.deepEqual(sites.map(s => [s.defaultIdealDurationMinutes, s.defaultPostingFrequency, defaultInterval(s, "")]),
    [[15,0,1],[10,1,1],[15,1,2],[30,1,2],[20,1,1],[30,1,1]]);
  for (const pkg of ["90DFP", "T1"]) assert.equal(defaultInterval(sites[4], pkg), 2);
  for (const name of ["Issuu", "Slides.com"]) assert.equal(totalPostingCopies(1, 12, resolvePostingCycle({name})), 5);
});

const load = createRequire(__filename);
function stub(path: string, exports: unknown) {
  const id = load.resolve(path);
  load.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}
let stale = false;
let committed = 0;
const writes: any[] = [];
stub("../lib/qc-posting", { reviewAccess: async () => ({ id: "operator", independentReview: false }) });
stub("../lib/prisma", {
  $transaction: async (callback: (tx: unknown) => Promise<void>) => {
    await callback({
      user: { findFirst: async () => ({name:"Agent"}), findMany: async () => [] },
      task: {
        findMany: async () => tasks,
        updateMany: async (args: any) => {
          writes.push(args);
          return { count: stale && args.where.id === "b" ? 0 : 1 };
        },
      },
      activityLog: { createMany: async () => {} },
      notification: { createMany: async () => {} },
    });
    committed++;
  },
});
const { POST } = load("../app/api/tasks/bulk-complete/route");
const send = (patch = {}) => POST(new Request("https://example.org", {
  method: "POST",
  body: JSON.stringify({ agentId:"agent", clientId:"client", categoryId:"category",
    completedAt:updatedAt, reviewed:true, rows, ...patch }),
}));

test("review, assignment, stale revision and transaction guards", async () => {
  assert.equal((await send({reviewed:false})).status, 400);
  assert.equal((await send({rows:[rows[0],rows[0]]})).status, 400);
  assert.equal((await send({completedAt:"2099-01-01T00:00:00.000Z"})).status, 400);
  assert.equal(writes.length, 0);
  stale = true;
  assert.equal((await send()).status, 409);
  assert.equal(committed, 0);
  stale = false;
  assert.equal((await send()).status, 200);
  assert.equal(committed, 1);
  const {where, data} = writes[0];
  assert.equal(where.assignedToId, "operator");
  assert.equal(where.categoryId, "category");
  assert.equal(where.updatedAt.toISOString(), updatedAt);
  assert.equal(data.assignedToId, "agent");
  assert.equal(data.status, "qc_approved");
  assert.equal(data.qcReview.reviewerId, "operator");
  assert.equal(data.password, " pass ");
});
