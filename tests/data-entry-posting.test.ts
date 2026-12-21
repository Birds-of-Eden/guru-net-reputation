import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import { generate } from "../lib/data-entry-generation";
import {
  COMMUNICATION_PREFIX, POST_PREFIX, occupiedSlots, parseOverride, postingWindow,
  requestedSlots, schedule, taskKey, type Site,
} from "../lib/data-entry-posting";
import { addCalendarDays, addWorkingDays } from "../utils/working-days";

const start = new Date(2026, 10, 13); // Friday, anchor = Tue 24 Nov
const client = {
  startDate: start, dueDate: new Date(2027, 1, 20), renewalDate: null, package: { totalMonths: 3 },
};
const window = postingWindow(client);
const site: Site = {
  clientId: "client", assignmentId: "assignment", assetId: 1, frequency: 3,
  category: "Social Activity", cycle: { interval: 1, offset: 0 },
};
const slots = schedule(site, window);
const manual = { clientId: site.clientId, countsByType: { social_site: 3 } };

test("Auto and Remaining partition the same anchored schedule including today", () => {
  assert.deepEqual(window.anchor, new Date(2026, 10, 24));
  assert.equal(slots.length, 9);
  const today = new Date(2026, 11, 14);
  const auto = requestedSlots(slots, "auto", today, window, site);
  const future = requestedSlots(slots, "remaining", today, window, site);
  assert.equal(auto.length, 3);
  assert.deepEqual([...auto, ...future], slots);
  assert.equal(schedule(site, postingWindow({ ...client, dueDate: today })).length, 3);
  assert.equal(schedule(site, postingWindow({ ...client, package: { totalMonths: 1 } })).length, 3);
  assert.equal(schedule(site, postingWindow({ ...client, package: null })).length, 9);
});

test("IDs separate sites, clients, assignments and renewal windows and survive frequency changes", () => {
  const ids = [site, { ...site, assetId: 2 }, { ...site, clientId: "b" }, { ...site, assignmentId: "new" }]
    .map(s => schedule(s, window)[0].id);
  const renewed = postingWindow({ ...client, renewalDate: new Date(2027, 0, 5) });
  const first = schedule(site, renewed)[0];
  assert.deepEqual(first.due, renewed.anchor);
  assert.equal(new Set([...ids, first.id]).size, 5);
  const lower = schedule({ ...site, frequency: 2 }, window);
  assert.equal(lower[2].id, slots[3].id);
  const rows = [slots[0], slots[2]].map(s => ({ id: s.id, dueDate: s.due, task_field_01: s.period }));
  assert.equal(occupiedSlots(lower, rows, window, site).size, 2);
  assert.equal(occupiedSlots([first], rows, renewed, site).size, 0);
});

test("manual override cannot leave the active period, add slots, or move a fixed milestone", () => {
  const alt = { ...site, cycle: { interval: 2, offset: 1 } };
  const active = schedule(alt, window);
  const select = (value: string) => requestedSlots(active, "manual", start, window, alt, parseOverride(value));
  const moved = select("2027-01-06");
  assert.deepEqual(moved.map(s => s.id), active.map(s => s.id));
  assert.equal(moved.length, 3);
  assert.ok(moved.every(s => +s.due === +new Date(2027, 0, 6)));
  for (const bad of ["2026-11-24", "2027-01-09", "2027-02-23", "2026-02-31", "bad"]) {
    assert.throws(() => select(bad));
  }
  const fixed = { ...site, category: "Backlinks" };
  const milestones = schedule(fixed, window);
  assert.deepEqual(milestones.map(s => s.due), [addCalendarDays(start, 30), addCalendarDays(start, 60)]);
  assert.throws(() => requestedSlots(milestones, "manual", start, window, fixed, new Date(2026, 11, 14)));
  assert.equal(schedule({ ...fixed, frequency: 0 }, window).length, 0);
  assert.equal(schedule({ ...fixed, cycle: alt.cycle }, window).length, 1);
});

test("legacy duplicates, moved dates, gaps and undated rows reserve capacity without modifying history", () => {
  const legacy = { id: "old", dueDate: slots[1].due, task_field_01: null };
  const history = [legacy, { ...legacy, id: "old2" }];
  const copy = structuredClone(history);
  const used = occupiedSlots(slots, history, window, site);
  assert.equal(used.size, 2);
  assert.ok(used.has(slots[1].id));
  assert.deepEqual(history, copy);
  const moved = { id: slots[0].id, task_field_01: slots[0].period, dueDate: slots[3].due };
  assert.equal(occupiedSlots(slots, [moved], window, site).size, 2);
  assert.equal(occupiedSlots(slots, [{ ...legacy, dueDate: null }], window, site).size, slots.length);
});

test("distinct occurrences on the same working day remain valid", () => {
  const dense = schedule({ ...site, frequency: 60 }, window);
  assert.equal(new Set(dense.map(s => s.id)).size, 180);
  assert.ok(+dense[0].due === +dense[1].due);
});

// No database writes. Model the lock at the SQL call (not around generate),
// and enforce unique Task.id independently in the simulated INSERT.
function fixture() {
  const rows: Prisma.TaskCreateManyInput[] = [];
  const logs: Prisma.ActivityLogCreateManyInput[] = [];
  const notifications: Prisma.NotificationCreateManyInput[] = [];
  const counts = new Map<string, number>();
  const control = { failNotifications: false, raceId: "", noAgent: false };
  const sources = [1, 1, 2, 3].map(id => ({
    name: "Same Task", priority: "medium", completionLink: "link-" + id,
    email: "fixture@example.test", username: "fixture", password: "fixture",
    templateSiteAsset: { id, type: "social_site", defaultPostingFrequency: 3 },
    category: { name: "Social Asset Creation" },
  }));
  const settings = [
    { templateSiteAssetId: 2, requiredFrequency: 2, assignmentsiteassetsetting_field_03: 2, assignmentsiteassetsetting_field_04: 1 },
    { templateSiteAssetId: 3, requiredFrequency: 0 },
  ];
  let tail = Promise.resolve();
  let locks = 0;
  const today = new Date();
  const startDate = addCalendarDays(today, -22);
  const dates = { ...client, startDate, dueDate: addCalendarDays(startDate, 106) };
  const agent = (id: string) => control.noAgent || id === "inactive" ? null : { id, name: id };
  const db = {
    async $transaction(run, options) {
      assert.equal(options.isolationLevel, "ReadCommitted");
      let unlock: () => void;
      let locked = false;
      let rollback = () => {};
      try {
        return await run({
          async $queryRaw(query: TemplateStringsArray, key: string) {
            if (query.join("").includes("FOR SHARE")) return [{ id: key }];
            assert.match(query.join(""), /pg_advisory_xact_lock/);
            assert.equal(key, "data-entry:client");
            const previous = tail;
            tail = new Promise(resolve => { unlock = resolve; });
            await previous;
            locked = true;
            locks++;
            const initial = structuredClone({ rows, counts, logs, notifications });
            rollback = () => {
              rows.splice(0, rows.length, ...initial.rows);
              logs.splice(0, logs.length, ...initial.logs);
              notifications.splice(0, notifications.length, ...initial.notifications);
              counts.clear();
              initial.counts.forEach((value, key) => counts.set(key, value));
            };
          },
          client: { findUnique: () => { assert.ok(locked); return dates; } },
          assignment: { findFirst: () => ({ id: site.assignmentId, siteAssetSettings: settings }) },
          assetType: { findMany: () => [{ slug: "social_site" }] },
          user: {
            findUnique({ where }) { assert.equal(where.status, "active"); return agent(where.id); },
            findFirst: () => agent("fallback"),
          },
          clientTeamMember: { upsert({ create, update }) {
            const id = create.agentId;
            counts.set(id, counts.has(id) ? counts.get(id) + update.assignedTasks.increment : create.assignedTasks);
          } },
          activityLog: { createMany: ({ data }) => logs.push(...data) },
          notification: { createMany({ data }) {
            if (control.failNotifications) throw Error("notification failure");
            notifications.push(...data);
          } },
          taskCategory: { findMany: () => [site.category, "Social Communication", "Blog Posting"].map(name => ({ id: name, name })) },
          task: {
            groupBy: () => control.noAgent ? [] : [{ assignedToId: "top" }],
            findMany({ where }) {
              assert.ok(locked);
              if (where.status === "qc_approved") return sources;
              return rows.map(row => ({
                assignedToId: null, completedAt: null, templateSiteAssetId: null,
                ...row, category: { name: row.categoryId },
              }));
            },
            updateManyAndReturn({ where, data }) {
              assert.equal(where.assignedToId, null);
              assert.equal(where.status, "pending");
              assert.equal(where.completedAt, null);
              assert.equal(where.templateSiteAssetId, null);
              assert.deepEqual(Object.keys(data), ["assignedToId"]);
              const claimed = [];
              for (const row of rows) {
                if (row.id === control.raceId) row.assignedToId = "outside";
                if (!where.id.in.includes(row.id) || row.assignedToId != null || row.completedAt != null ||
                    row.status !== where.status || row.templateSiteAssetId != null ||
                    row.clientId !== where.clientId || row.assignmentId !== where.assignmentId) continue;
                row.assignedToId = data.assignedToId;
                claimed.push({ id: row.id, dueDate: row.dueDate });
              }
              return claimed;
            },
            async createManyAndReturn({ data, skipDuplicates }) {
              assert.equal(skipDuplicates, true);
              await new Promise(resolve => setImmediate(resolve));
              const created = [];
              for (const row of data) {
                if (rows.some(t => t.id === row.id)) continue;
                assert.ok(row.assignedToId);
                rows.push(row);
                created.push({ ...row, assignedTo: row.assignedToId ? { id: row.assignedToId } : null });
              }
              return created;
            },
          },
        });
      } catch (error) {
        rollback();
        throw error;
      } finally {
        if (locked) unlock();
      }
    },
  } as unknown as Parameters<typeof generate>[3];
  return { db, sources, rows, dates, settings, logs, counts, notifications, control, locks: () => locks };
}

test("simultaneous Auto/Manual/Remaining, retries and renamed QC sources cannot duplicate a slot", async () => {
  const { db, rows, sources, locks } = fixture();
  const responses = await Promise.all(Array.from({ length: 18 }, (_, i) =>
    generate((["auto", "manual", "remaining"] as const)[i % 3], { ...manual, assigneeId: "agent" }, "actor", db)));
  assert.equal(locks(), 18);
  const posts = rows.filter(r => r.id.startsWith(POST_PREFIX));
  assert.equal(posts.length, 11);
  assert.equal(posts.filter(r => r.task_field_03 === 1).length, 9);
  assert.equal(posts.filter(r => r.task_field_03 === 2).length, 2);
  assert.ok(posts.every(r => !r.templateSiteAssetId && r.task_field_04 && r.task_field_01));
  assert.equal(rows.filter(r => r.id.startsWith(COMMUNICATION_PREFIX)).length, 2);
  assert.equal(new Set(responses.flatMap(r => r.tasks.map(t => t.id))).size, rows.length);
  assert.equal(responses.reduce((n, r) => n + r.created, 0), rows.length);
  assert.ok(responses[2].created > 0 && responses[2].tasks.every(t => t.assignedTo?.id === "agent"));
  for (const src of sources) src.name = "Renamed";
  assert.equal((await generate("manual", manual, "actor", db)).created, 0);
  assert.equal((await generate("remaining", { ...manual, assigneeId: "agent" }, "actor", db)).created, 0);
});

test("manual targets are idempotent across clicks, legacy category requests and over-sized counts", async () => {
  const { db, rows } = fixture();
  const request = { ...manual, countsByType: { social_site: 1 } };
  assert.equal((await generate("manual", request, "actor", db)).created, 2);
  assert.equal((await generate("manual", request, "actor", db)).created, 0);
  const legacy = { clientId: "client", counts: { "Social Activity": 3 } };
  assert.equal((await generate("manual", legacy, "actor", db)).created, 1);
  assert.equal((await generate("manual", legacy, "actor", db)).created, 0);
  assert.equal((await generate("manual", { ...manual, countsByType: { social_site: 999 } }, "actor", db)).created, 8);
  assert.equal(rows.length, 11);
  for (const value of [-1, 1.5, "3", Infinity]) {
    await assert.rejects(generate("manual", { ...manual, countsByType: { social_site: value } }, "actor", db));
  }
});

test("override rejects inactive windows before writes, then caps a repeated request in the active period", async () => {
  const { db, dates, rows } = fixture();
  const anchor = addWorkingDays(dates.startDate, 7);
  const date = (d: Date) => [d.getFullYear(), String(d.getMonth()+1).padStart(2,"0"), String(d.getDate()).padStart(2,"0")].join("-");
  await assert.rejects(generate("manual", { ...manual, dueDate: date(anchor) }, "actor", db));
  assert.equal(rows.length, 0);
  const dueDate = date(addCalendarDays(anchor, 35));
  const request = { ...manual, dueDate, countsByType: { social_site: 10 } };
  assert.equal((await generate("manual", request, "actor", db)).created, 5);
  assert.equal((await generate("manual", request, "actor", db)).created, 0);
  assert.ok(rows.every(r => date(new Date(r.dueDate)) === dueDate && r.task_field_01 === "initial:1"));
});

test("linked QC postings and unlinked legacy rows consume slots, never become new sources", async () => {
  const { db, rows, dates } = fixture();
  const first = schedule(site, postingWindow(dates));
  rows.push(
    { id: "qc-post", templateSiteAssetId: 1, name: "Renamed", categoryId: site.category, dueDate: first[0].due },
    { id: "legacy", completionLink: "link-1", name: "Unrelated", categoryId: site.category, dueDate: first[2].due },
    { id: "old-sc", completionLink: "link-1", name: "Changed", categoryId: "Social Communication", dueDate: first[1].due },
  );
  const before = structuredClone(rows);
  const result = await generate("manual", manual, "actor", db);
  assert.equal(result.created, 3); // site 1 gap + both slots for site 2
  assert.ok(result.tasks.some(t => t.id === first[1].id));
  assert.deepEqual(rows.slice(0, 3), before);
  assert.equal((await generate("manual", manual, "actor", db)).created, 0);
  await generate("auto", { clientId: site.clientId }, "actor", db);
  assert.ok(!rows.some(t => t.id.startsWith(COMMUNICATION_PREFIX) && t.task_field_03 === 1));
});

test("a renewal starts a separate schedule and counts legacy renewal tasks only in their period", async () => {
  const { db, rows, dates } = fixture();
  const first = await generate("manual", manual, "actor", db);
  const before = structuredClone(rows);
  const renewalDate = addCalendarDays(dates.startDate, 110);
  Object.assign(dates, { renewalDate, dueDate: addCalendarDays(renewalDate, 90) });
  const renewed = schedule(site, postingWindow(dates));
  rows.push({ id: "renewal-task", name: "Legacy", categoryId: site.category, completionLink: "link-1", dueDate: renewed[0].due });
  const result = await generate("manual", manual, "actor", db);
  assert.equal(result.created, first.created - 1);
  assert.ok(!result.tasks.some(t => t.id === renewed[0].id));
  assert.deepEqual(rows.slice(0, before.length), before);
  assert.equal((await generate("manual", manual, "actor", db)).created, 0);
});

test("all three handlers reject missing client IDs before database access", async () => {
  const routes = [
    await import("../app/api/tasks/create-dataentry-posting-tasks/route"),
    await import("../app/api/tasks/create-dataentry-posting-tasks/auto/route"),
    await import("../app/api/tasks/remain-tasks-create-and-distrubution/route"),
  ];
  for (const route of routes) {
    const result = await route.POST(new Request("http://localhost", { method: "POST", body: "{}" }));
    assert.equal(result.status, 400);
  }
});

// Reproduce the original three postings and two communication rows without
// referencing a real client, a live Prisma connection or the production routes.
function multiMonthFixture() {
  const f = fixture();
  f.dates.startDate = addCalendarDays(new Date(), -17);
  f.dates.dueDate = addCalendarDays(f.dates.startDate, 90);
  f.sources.splice(1, 1);
  f.settings.length = 0;
  const w = postingWindow(f.dates);
  for (const [i, src] of f.sources.entries()) {
    const type = ["social_site", "web2_site", "other_asset"][i];
    const frequency = [1, 3, 1][i];
    const interval = [1, 1, 2][i];
    const assetId = src.templateSiteAsset.id;
    src.name = ["Behance", "Medium", "Triberr"][i];
    Object.assign(src.templateSiteAsset, { type, defaultPostingFrequency: frequency });
    f.settings.push({ templateSiteAssetId: assetId, requiredFrequency: frequency,
      assignmentsiteassetsetting_field_03: interval, assignmentsiteassetsetting_field_04: 0 });
    const target = { ...site, assetId, frequency, cycle: { interval, offset: 0 } };
    const slot = schedule(target, w)[0];
    const base = {
      clientId: site.clientId, assignmentId: site.assignmentId, task_field_03: assetId,
      assignedToId: null, dueDate: slot.due, status: "pending" as const, notes: "preserve",
    };
    f.rows.push({ ...base, name: src.name, id: slot.id, task_field_01: slot.period,
      task_field_04: slot.occurrence, categoryId: i === 1 ? "Blog Posting" : "Social Activity" });
    if (i < 2) f.rows.push({ ...base, name: "Communication", categoryId: "Social Communication",
      id: taskKey(COMMUNICATION_PREFIX, target) });
  }
  return f;
}

test("five unassigned tasks recover once under competing retries, including communication", async () => {
  const { rows, db, logs, counts, notifications } = multiMonthFixture();
  const original = structuredClone(rows);
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) =>
    generate("auto", { clientId: site.clientId, assigneeId: "spoofed" }, "user-" + i, db)));
  assert.equal(results.reduce((sum, r) => sum + r.created, 0), 0);
  assert.equal(results.reduce((sum, r) => sum + r.recovered, 0), 5);
  assert.equal(results.filter(r => r.outcome === "already_created").length, 11);
  const winner = results.find(r => r.outcome === "recovered")!.assignedTo.id;
  assert.match(winner, /^user-/);
  assert.deepEqual(rows, original.map(row => ({ ...row, assignedToId: winner })));
  assert.equal(counts.get(winner), 5);
  assert.equal(counts.size, 1);
  assert.equal(logs.length, 5);
  assert.equal(new Set(logs.map(l => l.entityId)).size, 5);
  assert.equal(notifications.length, 5);
  assert.ok(notifications.every(n => n.userId === winner));
});

test("manual recovers only selected assets, then creates and assigns missing targets", async () => {
  const { db, rows, counts } = multiMonthFixture();
  const request = { clientId: "client", countsByType: { web2_site: 3 }, assigneeId: "spoofed" };
  const result = await generate("manual", request, "acting", db);
  assert.deepEqual([result.created, result.recovered, result.assigned], [2, 2, 4]);
  assert.equal(counts.get("acting"), 4);
  assert.ok(rows.every(t => t.assignedToId === (t.task_field_03 === 2 ? "acting" : null)));
  const again = await generate("manual", request, "different", db);
  assert.equal(again.outcome, "already_created");
  assert.equal(again.assigned, 0);
  assert.equal(counts.size, 1);
});

test("remaining assigns future tasks to the requested agent, retries only unassigned future tasks", async () => {
  const { db, rows, counts } = multiMonthFixture();
  const past = structuredClone(rows);
  const request = { clientId: "client", assigneeId: "selected" };
  const created = await generate("remaining", request, "acting", db);
  assert.equal(created.created, 11);
  assert.equal(created.recovered, 0);
  assert.equal(counts.get("selected"), 11);
  rows[5].assignedToId = null;
  const result = await generate("remaining", { clientId: "client" }, "acting", db);
  assert.deepEqual([result.created, result.recovered, result.assignedTo.id], [0, 1, "top"]);
  assert.deepEqual(rows.slice(0, 5), past);
  assert.equal(rows.filter(t => t.assignedToId === "selected").length, 10);
  assert.equal(counts.get("top"), 1);
});

test("recovery preserves historical, previously assigned, completed and concurrently claimed rows", async () => {
  const { db, rows, control, logs } = multiMonthFixture();
  rows[0].assignedToId = "original";
  rows[1].status = "completed";
  rows[2].completedAt = new Date();
  rows[3].dueDate = addCalendarDays(new Date(), -200);
  control.raceId = rows[4].id;
  rows.push({ ...rows[4], id: "legacy-unlinked" });
  const before = structuredClone(rows);
  const result = await generate("auto", { clientId: site.clientId }, "acting", db);
  assert.equal(result.assigned, 0);
  before[4].assignedToId = "outside";
  assert.deepEqual(rows, before);
  assert.equal(logs.length, 0);
});

test("no eligible tasks and missing assignee differ from an already-created schedule", async () => {
  const { db, rows, control, logs } = multiMonthFixture();
  const before = structuredClone(rows);
  const none = await generate("auto", { clientId: "client", onlyType: "absent" }, "acting", db);
  assert.equal(none.outcome, "no_eligible_tasks");
  assert.match(none.message, /No Eligible Tasks/);
  await assert.rejects(generate("auto", manual, "", db), /Sign in/);
  control.noAgent = true;
  for (const mode of ["auto", "manual", "remaining"] as const) {
    await assert.rejects(generate(mode, manual, "acting", db), /Assignment Pending/);
  }
  assert.deepEqual(rows, before);
  assert.equal(logs.length, 0);
});

test("failed assignment bookkeeping rolls back creation and recovery, then retry succeeds once", async () => {
  const { db, rows, control, counts, logs, notifications } = multiMonthFixture();
  const before = structuredClone(rows);
  control.failNotifications = true;
  await assert.rejects(generate("manual", manual, "acting", db), /Assignment Pending.*No changes/);
  assert.deepEqual(rows, before);
  assert.equal(counts.size + logs.length + notifications.length, 0);
  control.failNotifications = false;
  const retry = await generate("manual", manual, "acting", db);
  assert.deepEqual([retry.created, retry.recovered, retry.assigned], [2, 2, 4]);
  assert.equal(counts.get("acting"), 4);
});

test("stale distribution requests cannot reassign generated postings or communication", async () => {
  const { POST } = await import("../app/api/tasks/dataentry-distribute/route");
  const { rows } = multiMonthFixture();
  const response = await POST(new Request("http://localhost", {
    method: "POST",
    body: JSON.stringify({
      clientId: site.clientId,
      assignments: rows.map(row => ({ taskId: row.id, agentId: "different" })),
    }),
  }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).assignedTasks, 0);
});
