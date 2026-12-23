import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { addCalendarDays } from "../utils/working-days";

const load = createRequire(__filename);
function stub(path: string, exports: unknown) {
  const id = load.resolve(path);
  load.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

test("reviewed site generation leaves pending tasks unassigned for manual distribution", async () => {
  const now = new Date();
  const client = {
    name: "Client", startDate: addCalendarDays(now, -107), renewalDate: null,
    dueDate: addCalendarDays(now, 90), package: { totalMonths: 6 },
  };
  const source = {
    id: "source", name: "Site Task", status: "completed", assignedToId: "agent",
    assignment: { id: "a", templateId: "t", clientId: "c", client,
      siteAssetSettings: [{ templateSiteAssetId: 8, requiredFrequency: 1 }] },
    templateSiteAsset: { id: 8, name: "Site", templateId: "t", type: "web2_site",
      defaultPostingFrequency: 3, defaultIdealDurationMinutesForPosting: 15 },
  };
  const rows: any[] = [];
  let notifications = 0;
  const tx = {
    $queryRaw: async () => [{ id: "c" }],
    task: {
      findUnique: async () => source,
      findMany: async () => rows,
      createManyAndReturn: async ({ data }: any) => {
        rows.push(...data);
        return data;
      },
      update: async () => source,
    },
    user: { findUnique: async () => assert.fail("Should not select a posting agent") },
    assetType: { findUnique: async () => ({ slug: source.templateSiteAsset.type }) },
    taskCategory: { findMany: async () => ["Blog Posting", "Social Activity"].map(name => ({ id: name, name })) },
    clientTeamMember: { upsert: async () => assert.fail("Unexpected assignment counter") },
    activityLog: { createMany: async () => assert.fail("Unexpected assignment log") },
    notification: { createMany: async ({ data }: any) => { notifications += data.length; } },
  };
  stub("../lib/getAuthUser", { getAuthUser: async () => ({ id: "admin" }) });
  stub("../lib/prisma", {
    task: tx.task,
    user: { findUnique: async () => ({ id: "admin", role: { name: "admin" } }) },
    $transaction: async (callback: (db: typeof tx) => Promise<unknown>) => callback(tx),
  });
  const { triggerReviewedAsset } = load("../lib/qc-posting");
  await assert.rejects(triggerReviewedAsset("source", false), /approved/);
  source.status = "qc_approved";
  for (const type of ["social_site", "other_asset", "web2_site"]) {
    source.templateSiteAsset.type = type;
    const { preview } = await triggerReviewedAsset("source", true);
    assert.equal(preview.category, type === "web2_site" ? "Blog Posting" : "Social Activity");
    assert.deepEqual(preview.tasks.map((t: any) => t.month), [4, 5, 6]);
    assert.equal(rows.length, 0);
  }
  const created = await triggerReviewedAsset("source", false);
  assert.equal(created.postingTasks.length, 3);
  assert.ok(rows.every(r => r.assignedToId === null && r.status === "pending" && r.categoryId === "Blog Posting" &&
    r.templateSiteAssetId === 8 && r.idealDurationMinutes === 15));
  const retry = await triggerReviewedAsset("source", false);
  assert.equal(retry.preview.existing.length, 3);
  assert.equal(retry.postingTasks.length, 0);
  assert.equal(notifications, 0);

  // A previous customization cloned the site but left the source and
  // one dashboard posting on the original ID. Never initialize it twice.
  rows.splice(1);
  rows[0].templateSiteAssetId = null;
  source.assignment.templateId = "clone";
  Object.assign(tx, {
    activityLog: { findMany: async () => [{ details: {
      originalTemplateId: "t", customTemplateId: "clone",
      details: { settingsMigrated: [{ oldAssetId: 8, newAssetId: 18 }] },
    } }] },
    templateSiteAsset: { findUnique: async () => ({
      ...source.templateSiteAsset, templateId: "clone", id: 18,
    }) },
  });
  const cloned = await triggerReviewedAsset("source", true);
  assert.equal(cloned.preview.existing.length, 1);
  assert.equal(cloned.preview.tasks.length, 0);
  assert.equal((await triggerReviewedAsset("source", false)).postingTasks.length, 0);
  assert.equal(notifications, 0);
});
