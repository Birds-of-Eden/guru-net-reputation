import type { Prisma } from "@prisma/client";
import prisma from "./prisma";
import { getAuthUser } from "./getAuthUser";
import { insertReviewedPostings, lockPostingClient } from "./data-entry-generation";
import { POST_PREFIX, PostingError, postingWindow, requestedSlots, schedule } from "./data-entry-posting";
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

/** Shared by approval and the explicit QC trigger. No internal HTTP, cookies
 * forwarded to request origins, or client-provided identity/assignment IDs. */
export async function triggerReviewedAsset(taskId: string, startDate?: string) {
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
    await lockPostingClient(tx, clientId);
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
    const { assignment, templateSiteAsset: asset } = task;
    const client = assignment?.client;
    if (!client || assignment.clientId !== clientId || (task.clientId && task.clientId !== clientId) ||
        !asset || asset.templateId !== assignment.templateId) {
      throw new PostingError("Task, client and asset must belong to the same assignment", 409);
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
      required: setting?.requiredFrequency, defaultFreq: asset.defaultPostingFrequency,
    });
    const cycle = resolvePostingCycle(asset, setting);
    const window = postingWindow({ ...client, startDate: client.startDate ?? task.createdAt });
    const site = { clientId, assignmentId: assignment.id, assetId: asset.id, category, frequency,
      cycle, type: asset.type, src: { completionLink: task.completionLink } };
    const start = startDate ? new Date(startDate) : window.anchor;
    if (!Number.isFinite(+start) || (startDate && (start < window.anchor || start > window.end))) {
      throw new PostingError("Invalid posting start date");
    }
    const slots = schedule(site, { ...window, anchor: start });
    if (startDate) {
      const canonical = schedule(site, window);
      for (const slot of slots) {
        const available = requestedSlots(canonical, "manual", start, window, site, slot.due);
        if (!available.some(s => s.id === slot.id)) {
          throw new PostingError("Start date would move a posting outside its configured period");
        }
      }
    }
    const postingTasks = await insertReviewedPostings(tx, actor.id, task.assignedToId, client.name,
      site, window, slots, slot => ({
        name: `${asset.name || "Asset"} - ${slot.sequence}`,
        idealDurationMinutes: asset.defaultIdealDurationMinutes ?? 30,
        notes: `[AUTO-GENERATED] Posting ${slot.sequence}/${slots.length}\nFrequency: ${frequency}/month × ${window.periods} months (${postingCycleLabel(cycle)})\nClient Due: ${window.end.toDateString()}\nSpacing: evenly within active 30-day periods`,
      }));
    if (postingTasks.length) {
      await tx.task.update({
        where: { id: task.id, status: "qc_approved", assignedToId: task.assignedToId, AND: actor.scope },
        data: { notes: `${task.notes || ""}\n\n[POSTING GENERATED] ${postingTasks.length} ${category} tasks created for asset ${asset.name}. Start: ${start.toDateString()} → Due: ${window.end.toDateString()}` },
      });
    }
    return { message: `Created ${postingTasks.length} ${category} tasks`, startDate: start,
      dueDate: window.end, months: window.periods, postingTasks };
  }, { isolationLevel: "ReadCommitted", maxWait: 10000, timeout: 30000 });
}
