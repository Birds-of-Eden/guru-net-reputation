import assert from "node:assert/strict";
import test from "node:test";
import { postingWindow, reviewedPlan, schedule } from "../lib/data-entry-posting";
import { addCalendarDays } from "../utils/working-days";

const site = {
  clientId: "client", assignmentId: "assignment", assetId: 9,
  category: "Social Activity", frequency: 1, cycle: { interval: 1, offset: 0 },
  src: { completionLink: "https://example.com/new" },
};
const windowFor = (totalMonths: number) => postingWindow({
  startDate: new Date(2026, 0, 1), renewalDate: null,
  dueDate: new Date(2026, totalMonths, 1), package: { totalMonths },
});
const window = windowFor(12);
const monthFour = addCalendarDays(window.anchor, 94);
const history = schedule({ ...site, assetId: 8 }, window).map((slot, i) => ({
  id: slot.id, name: "Other - " + slot.sequence, status: i < 3 ? "qc_approved" : "pending",
  category: { name: site.category }, completionLink: null, notes: null,
  templateSiteAssetId: null, task_field_03: 8, task_field_01: slot.period, dueDate: slot.due,
}));

test("new sites keep the open cycle and package end even when other sites are scheduled ahead", () => {
  for (const months of [6, 8, 12]) {
    const plan = reviewedPlan(site, windowFor(months), history, monthFour);
    assert.deepEqual(plan.slots.map(s => s.sequence), Array.from({ length: months - 3 }, (_, i) => i + 4));
    assert.equal(plan.existing.length, 0);
    assert.ok(plan.slots.every(s => s.due >= monthFour));
  }
  const rows = history.map((r, i) => i === 3 ? { ...r, status: "qc_approved" } : r);
  assert.equal(reviewedPlan(site, window, rows, monthFour).slots.length, 8);
  assert.equal(reviewedPlan(site, window, [...rows, history[3]], monthFour).slots.length, 9);
  assert.equal(reviewedPlan({ ...site, category: "Blog Posting" }, window, rows, monthFour).slots.length, 9);
});

test("respect offset, frequency, milestones, disabled sites, renewal and expiry", () => {
  const alt = { ...site, frequency: 2, cycle: { interval: 2, offset: 1 } };
  const plan = reviewedPlan(alt, windowFor(8), [], monthFour);
  assert.deepEqual(plan.slots.map(s => s.period), [3,3,5,5,7,7].map(i => "initial:" + i));
  assert.equal(reviewedPlan({ ...site, frequency: 0 }, window, [], monthFour).slots.length, 0);
  assert.equal(reviewedPlan({ ...site, category: "Backlinks" }, window, [], monthFour).slots.length, 0);
  assert.equal(reviewedPlan(site, window, [], addCalendarDays(window.end, 1)).slots.length, 0);
  const renewed = { ...window, key: "renewal:2026-01-01" };
  assert.equal(reviewedPlan(site, renewed, history, window.anchor).slots.length, 12);
});

test("retry recognizes linked, dashboard and migrated postings and fills only missing slots", () => {
  const { slots } = reviewedPlan(site, window, history, monthFour);
  const created = slots.map((slot, i) => ({
    ...history[3], id: i === 1 ? "task_dep_previous" : slot.id,
    task_field_03: site.assetId, templateSiteAssetId: i % 2 ? null : site.assetId,
    task_field_01: slot.period, dueDate: slot.due,
  }));
  const retry = reviewedPlan(site, window, [...history, ...created], monthFour);
  assert.equal(retry.existing.length, 9);
  assert.deepEqual(retry.slots, []);
  assert.deepEqual(reviewedPlan(site, window, created.slice(1), monthFour).slots, slots.slice(0, 1));
});
