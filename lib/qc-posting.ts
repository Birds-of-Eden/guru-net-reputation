import type { Prisma } from "@prisma/client";
import prisma from "./prisma";
import { assignmentAssetHistory } from "./assignment-asset-history";
import { getAuthUser } from "./getAuthUser";
import { insertReviewedPostings, lockPostingClient } from "./data-entry-generation";
import { POST_PREFIX, PostingError, milestones, postingWindow, reviewedPlan } from "./data-entry-posting";
import { getPostingFrequency, postingCycleLabel, resolvePostingCycle } from "./posting-cycle";
import { getDefaultCategoryBySlug } from "./asset-types";
import { resolveCategoryFromMap } from "./asset-types.server";
import { TEMPLATE_ASSET_REMOVED_FIELD } from "./template-site-assets";

// Existing QC category mapping, including types outside the Data Entry panel.
const categories = {
  social_site: "Social Activity", web2_site: "Blog Posting", other_asset: "Social Activity",
  graphics_design: "Graphics Design", image_optimization: "Image Optimization",
  content_studio: "Content Studio", content_writing: "Content Writing", backlinks: "Backlinks",
  completed_com: "Completed.com", youtube_video_optimization: "YouTube Video Optimization",
  monitoring: "Monitoring", review_removal: "Review Removal", summary_report: "Summary Report",
  guest_posting: "Guest Posting",
};

export async function reviewAccess() {
  const session = await getAuthUser();
  if (!session?.id) throw new PostingError("Authentication required", 401);
  const actor = await prisma.user.findUnique({
    where: { id: session.id, status: "active" },
    select: { id: true, role: { select: { name: true } } },
  });
  const role = actor?.role?.name;
  if (!actor || !role || !["qc", "admin", "manager", "data_entry"].includes(role)) {
    throw new PostingError("Review access denied", 403);
  }
  // Match the supervised queue in /api/tasks. Data Entry's own completion
  // dialog records a review but keeps generation under its dashboard controls.
  const scope: Prisma.TaskWhereInput = role === "qc"
    ? { assignedTo: { is: { qcId: actor.id } } }
    : role === "data_entry" ? {
        dataEntryReport: {
          path: ["submittedByUserId"],
          equals: actor.id,
        },
      } : {};
  return { id: actor.id, scope, independentReview: role !== "data_entry" };
}

/** Only the explicit per-asset generation action should call this. */
export async function triggerReviewedAsset(taskId: string, previewOnly: boolean) {
  const actor = await reviewAccess();
  if (!actor.independentReview) throw new PostingError("QC posting access denied", 403);
  const source = await prisma.task.findUnique({
    where: { id: taskId, AND: actor.scope },
    select: { assignment: { select: { clientId: true } } },
  });
  if (!source) throw new PostingError("Task unavailable", 404);
  const clientId = source.assignment?.clientId;
  if (!clientId) throw new PostingError("Task missing client assignment");

  return prisma.$transaction(async tx => {
    if (!previewOnly) await lockPostingClient(tx, clientId);
    const task = await tx.task.findUnique({
      where: { id: taskId, AND: actor.scope },
      include: {
        templateSiteAsset: true,
        category: { select: { name: true } },
        assignment: { include: {
          siteAssetSettings: true,
          client: { select: { name: true, startDate: true, renewalDate: true, dueDate: true,
            package: { select: { totalMonths: true } } } },
        } },
      },
    });
    if (!task) throw new PostingError("Task unavailable", 404);
    const { assignment, templateSiteAsset: sourceAsset } = task;
    const client = assignment?.client;
    if (!client || assignment.clientId !== clientId || (task.clientId && task.clientId !== clientId) ||
        !sourceAsset || !assignment.templateId) {
      throw new PostingError("Task unavailable for this assignment", 409);
    }
    let asset = sourceAsset;
    const assetIds = [sourceAsset.id];
    if (sourceAsset.templateId !== assignment.templateId) {
      const aliases = await assignmentAssetHistory(tx, assignment.id, assignment.templateId);
      const currentId = aliases.get(sourceAsset.id);
      const current = currentId && await tx.templateSiteAsset.findUnique({
        where: { id: currentId, templateId: assignment.templateId },
      });
      if (!current) throw new PostingError("This site is no longer in the current template", 409);
      asset = current;
      assetIds.push(current.id);
      for (const [prior, target] of aliases) {
        if (target === current.id && prior !== sourceAsset.id) assetIds.push(prior);
      }
    }
    if (!task.assignedToId || task.status !== "qc_approved" || asset[TEMPLATE_ASSET_REMOVED_FIELD] ||
        task.notes?.startsWith("[AUTO-GENERATED] Posting ") || task.id.startsWith(POST_PREFIX)) {
      throw new PostingError("An approved, assigned source asset is required", 409);
    }
    const type = await tx.assetType.findUnique({
      where: { slug: asset.type, isActive: true }, select: { slug: true, categoryName: true },
    });
    if (!type) throw new PostingError("Invalid asset type");
    const category = resolveCategoryFromMap(type.slug, categories, new Map([[type.slug, type]]),
      getDefaultCategoryBySlug(), "Social Activity");
    if (category === task.category?.name && ["Social Activity", "Blog Posting"].includes(category)) {
      throw new PostingError("A posting cannot generate other postings", 409);
    }
    const setting = assignment.siteAssetSettings.find(s => s.templateSiteAssetId === asset.id);
    const frequency = getPostingFrequency({
      required: setting?.requiredFrequency, defaultFreq: asset.defaultPostingFrequency ?? (milestones.has(category) ? 1 : 0),
    });
    const cycle = resolvePostingCycle(asset, setting);
    const window = postingWindow({ ...client, startDate: client.startDate ?? task.createdAt });
    const site = { clientId, assignmentId: assignment.id, assetId: asset.id, category, frequency,
      cycle, type: asset.type, src: { name: task.name, completionLink: task.completionLink } };
    const rows = await tx.task.findMany({
      where: {
        assignmentId: assignment.id, OR: [{ clientId }, { clientId: null }],
        id: { not: task.id },
        AND: [{ OR: [
          { category: { name: category } },
          { templateSiteAssetId: { in: assetIds } },
          { task_field_03: { in: assetIds } },
        ] }],
      },
      select: {
        id: true, name: true, dueDate: true, status: true, templateSiteAssetId: true,
        task_field_01: true, task_field_03: true, completionLink: true, notes: true,
        category: { select: { name: true } },
      },
    });
    for (const row of rows) {
      if (assetIds.includes(row.templateSiteAssetId)) row.templateSiteAssetId = asset.id;
      if (assetIds.includes(row.task_field_03)) row.task_field_03 = asset.id;
    }
    const plan = reviewedPlan(site, window, rows, new Date());
    const existing = plan.existing.filter(row => row.status !== "cancelled");
    // This button initializes a site once. Existing schedules belong to the
    // distribution tools, even when they do not cover every future cycle.
    const slots = existing.length ? [] : plan.slots;
    const name = (sequence: number) => `${asset.name || "Asset"} - ${sequence}`;
    const preview = {
      category, requiredFrequency: milestones.has(category) && frequency ? 1 : frequency, postingCycle: postingCycleLabel(cycle),
      existing: existing.map(({ id, name, status }) => ({ id, name, status })),
      tasks: slots.map(slot => ({
        name: name(slot.sequence), dueDate: slot.due, month: Number(slot.period.split(":").pop()) + 1,
      })),
    };
    const summary = {
      preview, startDate: slots[0]?.due ?? null, dueDate: window.end, months: window.periods,
    };
    if (previewOnly || !slots.length) {
      const message = existing.length ? "Tasks already created" : !frequency ? "Posting frequency is disabled"
        : slots.length ? "Ready to generate"
        : "No remaining posting cycles";
      return { ...summary, message, postingTasks: [] };
    }
    const postingTasks = await insertReviewedPostings(tx, site, slots, slot => ({
        name: name(slot.sequence),
        idealDurationMinutes: asset.defaultIdealDurationMinutesForPosting ?? asset.defaultIdealDurationMinutes ?? 30,
        notes: `[AUTO-GENERATED] Posting ${slot.sequence}\nFrequency: ${frequency}/month (${postingCycleLabel(cycle)})\nClient Due: ${window.end.toDateString()}`,
      }));
    if (postingTasks.length) {
      await tx.task.update({
        where: { id: task.id, status: "qc_approved", assignedToId: task.assignedToId, AND: actor.scope },
        data: { notes: `${task.notes || ""}\n\n[POSTING GENERATED] ${postingTasks.length} ${category} tasks created for asset ${asset.name}.` },
      });
    }
    return { ...summary, message: `Created ${postingTasks.length} unassigned ${category} tasks`, postingTasks };
  }, { isolationLevel: "ReadCommitted", maxWait: 10000, timeout: 30000 });
}
