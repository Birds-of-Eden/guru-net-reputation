import { ClientUnavailable, lockClientForWork } from "@/lib/client-status";
import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import type { Prisma, TaskPriority } from "@prisma/client";
import prisma from "./prisma";
import { activeTemplateAssetsWhere } from "./template-site-assets";
import {
  getDefaultCategoryBySlug,
  normalizeAssetTypeSlug,
} from "./asset-types";
import { resolveCategoryFromMap } from "./asset-types.server";
import { getPostingFrequency, resolvePostingCycle } from "./posting-cycle";
import {
  COMMUNICATION_PREFIX,
  POST_PREFIX,
  PostingError,
  day,
  milestones,
  occupiedSlots,
  parseOverride,
  postingWindow,
  requestedSlots,
  schedule,
  taskKey,
  type Mode,
  type Site,
  type Slot,
} from "./data-entry-posting";

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];
const SOCIAL = "Social Communication";
const categories = {
  social_site: "Social Activity",
  other_asset: "Social Activity",
  web2_site: "Blog Posting",
  content_writing: "Content Writing",
  guest_posting: "Guest Posting",
  backlinks: "Backlinks",
  review_removal: "Review Removal",
  summary_report: "Summary Report",
};
const fallback = getDefaultCategoryBySlug();
// The old Manual endpoint routed some asset types to different categories.
const legacyCategories = new Map([
  ["graphics_design", "Social Activity"],
  ["image_optimization", "Social Activity"],
  ["youtube_video_optimization", "Social Activity"],
  ["content_studio", "Content Writing"],
  ["monitoring", "Summary Report"],
  ["completed_com", SOCIAL],
]);

function manualCounts(body: Record<string, unknown>) {
  const byType = body.countsByType && Object.keys(body.countsByType).length > 0;
  const raw = byType ? body.countsByType : body.counts;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new PostingError("Provide countsByType or counts.");
  }
  const counts = new Map<string, number>();
  for (const [key, value] of Object.entries(raw)) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new PostingError("Counts must be non-negative whole numbers.");
    }
    if (value) counts.set(byType ? normalizeAssetTypeSlug(key) : key, value);
  }
  return { byType, counts, override: parseOverride(body.dueDate) };
}

function priority(value: unknown): TaskPriority | undefined {
  if (!value) return;
  const p = String(value).toLowerCase();
  return p === "low" || p === "high" || p === "urgent" ? p : "medium";
}

const agentFields = { id: true, name: true, email: true } as const;
function activeAgent(tx: Tx, id: string) {
  return tx.user.findUnique({
    where: { id, status: "active" },
    select: agentFields,
  });
}

async function remainingAgent(tx: Tx, clientId: string, assigneeId?: string) {
  if (assigneeId) return activeAgent(tx, assigneeId);
  const [top] = await tx.task.groupBy({
    by: ["assignedToId"],
    where: { clientId, assignedTo: { is: { status: "active" } } },
    _count: { id: true },
    orderBy: { _count: { id: "desc" } },
    take: 1,
  });
  return top?.assignedToId
    ? activeAgent(tx, top.assignedToId)
    : tx.user.findFirst({
        where: {
          status: "active",
          role: { name: { in: ["agent", "data_entry", "staff"] } },
        },
        select: agentFields,
        orderBy: { createdAt: "asc" },
      });
}

async function sources(tx: Tx, clientId: string, templateId?: string) {
  const assignment = await tx.assignment.findFirst({
    where: {
      clientId,
      templateId: templateId === "none" ? undefined : templateId || undefined,
    },
    orderBy: [{ assignedAt: "desc" }, { id: "desc" }],
    select: {
      id: true,
      siteAssetSettings: {
        orderBy: { id: "asc" },
        select: {
          templateSiteAssetId: true,
          requiredFrequency: true,
          assignmentsiteassetsetting_field_03: true,
          assignmentsiteassetsetting_field_04: true,
        },
      },
    },
  });
  if (!assignment)
    throw new PostingError(
      "No existing assignment found for this client.",
      404,
    );
  const settings = new Map(
    assignment.siteAssetSettings.map((s) => [s.templateSiteAssetId, s]),
  );
  const types = await tx.assetType.findMany({
    where: { isActive: true },
    select: { slug: true, categoryName: true },
  });
  const typeMap = new Map(types.map((t) => [t.slug, t]));
  const approved = await tx.task.findMany({
    where: {
      assignmentId: assignment.id,
      OR: [{ clientId }, { clientId: null }],
      status: "qc_approved",
      templateSiteAsset: {
        is: { ...activeTemplateAssetsWhere, type: { in: [...typeMap.keys()] } },
      },
    },
    orderBy: [
      { templateSiteAssetId: "asc" },
      { completedAt: { sort: "desc", nulls: "last" } },
      { id: "asc" },
    ],
    select: {
      name: true,
      priority: true,
      idealDurationMinutes: true,
      completionLink: true,
      email: true,
      password: true,
      username: true,
      notes: true,
      category: { select: { name: true } },
      templateSiteAsset: {
        select: {
          id: true,
          type: true,
          name: true,
          defaultPostingFrequency: true,
          templatesiteasset_field_03: true,
          templatesiteasset_field_04: true,
        },
      },
    },
  });
  const sites = new Map<
    number,
    Site & { type: string; src: (typeof approved)[number] }
  >();
  for (const src of approved) {
    const asset = src.templateSiteAsset;
    if (!asset || sites.has(asset.id)) continue;
    const type = asset.type;
    const category = resolveCategoryFromMap(
      type,
      categories,
      typeMap,
      fallback,
      "Social Activity",
    );
    if (isLinkedPosting(src, category)) continue;
    const setting = settings.get(asset.id);
    const frequency = getPostingFrequency({
      required: setting?.requiredFrequency,
      defaultFreq:
        asset.defaultPostingFrequency ?? (milestones.has(category) ? 1 : 0),
    });
    if (!frequency) continue;
    sites.set(asset.id, {
      src,
      type,
      category,
      frequency,
      clientId,
      assignmentId: assignment.id,
      assetId: asset.id,
      cycle: resolvePostingCycle(asset, setting),
    });
  }
  return { assignmentId: assignment.id, sites: [...sites.values()] };
}

type Source = Awaited<ReturnType<typeof sources>>["sites"][number];

function isLinkedPosting(
  row: { notes: string | null; category: { name: string } | null },
  category: string,
) {
  // QC trigger-posting links its output to the asset. Setup tasks for custom
  // asset types can legitimately share their posting category.
  return (
    row.notes?.startsWith("[AUTO-GENERATED] Posting ") ||
    (row.category?.name === category &&
      ["Blog Posting", "Social Activity"].includes(category))
  );
}

async function history(tx: Tx, clientId: string, assignmentId: string) {
  return tx.task.findMany({
    where: { assignmentId, OR: [{ clientId }, { clientId: null }] },
    select: {
      id: true,
      name: true,
      templateSiteAssetId: true,
      dueDate: true,
      category: { select: { name: true } },
      clientId: true,
      assignedToId: true,
      status: true,
      completedAt: true,
      task_field_01: true,
      task_field_03: true,
      task_field_04: true,
      completionLink: true,
      notes: true,
    },
  });
}

type History = Awaited<ReturnType<typeof history>>;

function indexHistory(
  rows: History,
  sites: Array<
    Pick<Source, "assetId" | "type" | "category"> & {
      src: Pick<Source["src"], "completionLink">;
    }
  >,
) {
  const postings = new Map<number, History>();
  const communications = new Set<number>();
  const byId = new Map(sites.map((s) => [s.assetId, s]));
  const reserve = (assetId: number, row: History[number]) => {
    if (!postings.has(assetId)) postings.set(assetId, []);
    postings.get(assetId)!.push(row);
  };
  for (const row of rows) {
    if (row.id.startsWith("task_dem_")) {
      if (row.task_field_03 != null) reserve(row.task_field_03, row);
      continue;
    }
    if (
      row.id.startsWith(POST_PREFIX) ||
      row.id.startsWith(COMMUNICATION_PREFIX)
    ) {
      if (row.id.startsWith(COMMUNICATION_PREFIX))
        communications.add(row.task_field_03);
      else reserve(row.task_field_03, row);
      continue;
    }
    if (row.templateSiteAssetId != null) {
      const site = byId.get(row.templateSiteAssetId);
      if (site && isLinkedPosting(row, site.category))
        reserve(site.assetId, row);
      continue;
    }
    // Old generators copied the source link but omitted the asset FK. If it
    // cannot be resolved, reserve capacity on every plausible site, never
    // guess by task name or rewrite the historical row.
    const category = row.category?.name;
    if (!category) continue;
    const possible = sites.filter(
      (s) =>
        s.category === category ||
        legacyCategories.get(s.type) === category ||
        (category === SOCIAL &&
          (s.type === "social_site" || s.type === "web2_site")),
    );
    const matches = possible.filter(
      (s) => row.completionLink && s.src.completionLink === row.completionLink,
    );
    for (const site of matches.length ? matches : possible) {
      if (
        category === SOCIAL &&
        (site.type === "social_site" || site.type === "web2_site")
      ) {
        communications.add(site.assetId);
      } else reserve(site.assetId, row);
    }
  }
  return { postings, communications };
}

function communicationLabel(site: Source, base: string) {
  const { username, email, password, completionLink, name } = site.src;
  if (site.type === "social_site") return base || "Social";
  if (
    site.type !== "web2_site" ||
    !username ||
    !email ||
    !password ||
    !completionLink
  )
    return;
  if (/\bmedium\b/i.test(name)) return "Medium";
  if (/\btumblr\b/i.test(name)) return "Tumblr";
  if (/\bword\s*press\b/i.test(name)) return "Wordpress";
}

type Pending = { category: string; data: Prisma.TaskCreateManyInput };

async function insert(tx: Tx, pending: Pending[], assignedToId: string) {
  if (!pending.length) return [];
  const names = [...new Set(pending.map((p) => p.category))].sort();
  const select = { id: true, name: true } as const;
  const existing = await tx.taskCategory.findMany({
    where: { name: { in: names } },
    select,
  });
  const ids = new Map(existing.map((c) => [c.name, c.id]));
  const missing = names.filter((n) => !ids.has(n));
  if (missing.length) {
    await tx.taskCategory.createMany({
      data: missing.map((name) => ({ name })),
      skipDuplicates: true,
    });
    for (const c of await tx.taskCategory.findMany({
      where: { name: { in: missing } },
      select,
    })) {
      ids.set(c.name, c.id);
    }
  }
  return tx.task.createManyAndReturn({
    data: pending.map((p) => ({
      ...p.data,
      assignedToId,
      categoryId: ids.get(p.category)!,
    })),
    skipDuplicates: true,
    select: {
      id: true,
      name: true,
      status: true,
      priority: true,
      createdAt: true,
      dueDate: true,
      idealDurationMinutes: true,
      completionLink: true,
      email: true,
      password: true,
      username: true,
      notes: true,
      assignedTo: { select: agentFields },
      assignment: { select: { id: true } },
      category: { select },
      templateSiteAsset: { select: { ...select, type: true } },
    },
  });
}

// Only rows actually inserted or claimed in this transaction contribute to
// team counters, task_assigned events and notifications, including on retries.
async function recordAssignments(
  tx: Tx,
  clientId: string,
  clientName: string | null,
  actorId: string,
  agent: { id: string; name: string | null },
  tasks: { id: string; dueDate: Date | null }[],
) {
  if (!tasks.length) return;
  const agentId = agent.id;
  const at = new Date();
  await tx.clientTeamMember.upsert({
    where: { clientId_agentId: { clientId, agentId } },
    create: {
      clientId,
      agentId,
      assignedDate: at,
      assignedTasks: tasks.length,
    },
    update: { assignedTasks: { increment: tasks.length } },
  });
  await tx.activityLog.createMany({
    data: tasks.map((t) => ({
      id: "log_" + randomUUID(),
      entityType: "Task",
      entityId: t.id,
      userId: agentId,
      action: "task_assigned",
      details: {
        clientId,
        assignedBy: actorId,
        assignedAt: at.toISOString(),
        dueDate: t.dueDate?.toISOString() ?? null,
      },
    })),
  });
  await tx.notification.createMany({
    data: tasks.map((t) => ({
      userId: agentId,
      taskId: t.id,
      type: "general" as const,
      message:
        `${agent.name || "Agent"} has been assigned a new task for ${clientName || "Client"}` +
        (t.dueDate ? ` (due ${t.dueDate.toLocaleDateString()}).` : "."),
    })),
  });
}

class AssignmentPending extends Error {
  constructor(
    message: string,
    readonly status = 409,
    cause?: unknown,
  ) {
    super(message, { cause });
  }
}

export async function lockPostingClient(tx: Tx, clientId: string) {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${"data-entry:" + clientId}, 0))`;
  try {
    await lockClientForWork(tx, clientId);
  } catch (error) {
    if (error instanceof ClientUnavailable) throw new PostingError("Client not found", 404);
    throw error;
  }
}

// The QC generator owns one linked asset for the full package. It must reserve
// the same slots as dashboard generation, even if the source was renamed.
export async function insertReviewedPostings(
  tx: Tx,
  actorId: string,
  ownerId: string,
  clientName: string | null,
  site: Site & { type: string; src: { completionLink: string | null } },
  window: ReturnType<typeof postingWindow>,
  slots: Slot[],
  data: (
    slot: Slot,
  ) => Pick<
    Prisma.TaskCreateManyInput,
    "name" | "notes" | "idealDurationMinutes"
  >,
) {
  const { clientId, assignmentId, assetId, category } = site;
  const existing = indexHistory(await history(tx, clientId, assignmentId), [
    site,
  ]);
  const used = occupiedSlots(
    slots,
    (existing.postings.get(assetId) ?? []).filter(
      (row) => !row.id.startsWith("task_dem_"),
    ),
    window,
    site,
  );
  const pending = slots
    .filter((s) => !used.has(s.id))
    .map((slot) => ({
      category,
      data: {
        ...data(slot),
        id: slot.id,
        clientId,
        assignmentId,
        templateSiteAssetId: assetId,
        task_field_03: assetId,
        task_field_01: slot.period,
        task_field_04: slot.occurrence,
        dueDate: slot.due,
        status: "pending" as const,
        priority: "medium" as const,
      },
    }));
  if (!pending.length) return [];
  const owner = await activeAgent(tx, ownerId);
  if (!owner)
    throw new PostingError(
      "Assignment Pending. The source assignee is inactive.",
      409,
    );
  const created = await insert(tx, pending, owner.id);
  await recordAssignments(tx, clientId, clientName, actorId, owner, created);
  return created.map(({ id, name, dueDate }) => ({ id, name, dueDate }));
}

export async function generate(
  mode: Mode,
  body: {
    clientId: string;
    templateId?: string;
    onlyType?: string;
    priority?: string;
    assigneeId?: string;
    counts?: unknown;
    countsByType?: unknown;
    dueDate?: unknown;
  },
  actorId: string,
  db = prisma,
) {
  const clientId = body?.clientId;
  if (!clientId || typeof clientId !== "string")
    throw new PostingError("clientId is required");
  if (!actorId) throw new PostingError("Sign in to assign posting tasks.", 401);
  const manual = mode === "manual" ? manualCounts(body) : undefined;
  const onlyType = normalizeAssetTypeSlug(body.onlyType ?? "");
  const overridePriority = priority(body.priority);

  return db.$transaction(
    async (tx) => {
      // One transaction-scoped lock across all three entry points and workers.
      // READ COMMITTED gives each waiter a fresh snapshot after lock acquisition.
      await lockPostingClient(tx, clientId);
      const client = await tx.client.findUnique({
        where: { id: clientId },
        select: {
          name: true,
          startDate: true,
          renewalDate: true,
          dueDate: true,
          package: { select: { totalMonths: true } },
        },
      });
      if (!client) throw new PostingError("Client not found", 404);
      const window = postingWindow(client);
      const today = day(new Date());
      const { sites, assignmentId } = await sources(
        tx,
        clientId,
        body.templateId,
      );
      const rows = await history(tx, clientId, assignmentId);
      const existing = indexHistory(rows, sites);
      if (manual) {
        const manualDate = manual.override ? new Date(manual.override) : null;
        if (manualDate) manualDate.setHours(12);
        const pending: Pending[] = [];
        for (const site of sites) {
          if (onlyType && site.type !== onlyType) continue;
          const requested =
            manual.counts.get(manual.byType ? site.type : site.category) ?? 0;
          const base = site.src.name.replace(/\s*-\s*\d+$/, "").trim();
          const siteRows = existing.postings.get(site.assetId) ?? [];
          const previous = siteRows.length;
          const count = Math.min(requested, (site.cycle.maxPosts ?? Infinity) - previous);
          if (count <= 0) continue;
          const newSequences = new Array<number>(count);
          if (manualDate) {
            const numberedRows = siteRows.filter(
              (row) => row.dueDate && /-\s*\d+\s*$/.test(row.name),
            );
            const ordered: Array<{
              due: Date;
              row?: History[number];
              newIndex?: number;
            }> = [
              ...numberedRows.map((row) => ({ due: day(row.dueDate!), row })),
              ...Array.from({ length: count }, (_, newIndex) => ({
                due: day(manualDate),
                newIndex,
              })),
            ];
            ordered.sort((a, b) => {
              const byDate = +a.due - +b.due;
              if (byDate) return byDate;
              // Existing tasks keep their relative order; inserted tasks follow
              // them when several share the same due day.
              if (a.row && !b.row) return -1;
              if (!a.row && b.row) return 1;
              return String(a.row?.id ?? a.newIndex).localeCompare(
                String(b.row?.id ?? b.newIndex),
                undefined,
                { numeric: true },
              );
            });
            for (const [index, item] of ordered.entries()) {
              const sequence = index + 1;
              if (item.newIndex !== undefined) newSequences[item.newIndex] = sequence;
              if (item.row && item.row.name !== `${base} -${sequence}`) {
                await tx.task.update({
                  where: { id: item.row.id },
                  data: { name: `${base} -${sequence}` },
                });
              }
            }
          }
          for (let index = 1; index <= count; index++) {
            const identitySequence = previous + index;
            const sequence = manualDate
              ? newSequences[index - 1]
              : identitySequence;
            pending.push({
              category: site.category,
              data: {
                id: taskKey("task_dem_", site, identitySequence),
                clientId,
                assignmentId,
                name: `${base} -${sequence}`,
                status: "pending",
                dueDate: manualDate,
                priority: overridePriority ?? site.src.priority,
                idealDurationMinutes: site.src.idealDurationMinutes,
                completionLink: site.src.completionLink,
                email: site.src.email,
                password: site.src.password,
                username: site.src.username,
                notes: site.src.notes,
                task_field_03: site.assetId,
                task_field_04: sequence,
              },
            });
          }
        }
        if (!pending.length) {
          return {
            outcome: "no_eligible_tasks",
            message: "No manual task count was selected.",
            assigned: 0,
            recovered: 0,
            tasks: [],
            created: 0,
            assignmentId,
            assignedTo: null,
            cadence:
              "Manual extra cycles; numbered after existing Auto and Manual tasks",
          };
        }
        const assignedTo = await activeAgent(tx, actorId);
        if (!assignedTo)
          throw new AssignmentPending(
            "Assignment Pending. No active assignee is available.",
          );
        const tasks = await insert(tx, pending, assignedTo.id);
        await recordAssignments(
          tx,
          clientId,
          client.name,
          actorId,
          assignedTo,
          tasks,
        );
        return {
          outcome: tasks.length ? "created" : "already_created",
          message: tasks.length
            ? `Created ${tasks.length} manual extra task(s), numbered after existing cycles. Assigned ${tasks.length} to ${assignedTo.name || "you"}.`
            : "These manual cycles already exist.",
          assigned: tasks.length,
          recovered: 0,
          tasks,
          created: tasks.length,
          assignmentId,
          assignedTo,
          cadence:
            "Manual extra cycles; numbered after existing Auto and Manual tasks",
        };
      }
      const unassigned = new Map(
        rows
          .filter(
            (row) =>
              row.clientId === clientId &&
              row.assignedToId === null &&
              row.status === "pending" &&
              row.completedAt === null &&
              row.templateSiteAssetId === null,
          )
          .map((row) => [row.id, row]),
      );
      const recover = new Set<string>();
      const pending: Pending[] = [];
      const targets: {
        site: Source;
        requested: Slot[];
        occupied: Set<string>;
        previous: number;
        nextSerial: number;
      }[] = [];
      for (const site of sites) {
        if (onlyType && site.type !== onlyType) continue;
        const key = manual?.byType ? site.type : site.category;
        const count = manual?.counts.get(key);
        if (manual && !count) continue;
        const slots = schedule(site, window);
        const allRows = existing.postings.get(site.assetId) ?? [];
        const scheduledRows = allRows.filter(
          (row) => !row.id.startsWith("task_dem_"),
        );
        const occupied = occupiedSlots(slots, scheduledRows, window, site);
        const requested = requestedSlots(
          slots,
          mode,
          today,
          window,
          site,
          manual?.override,
        );
        const previous = client.renewalDate
          ? scheduledRows.filter((r) => r.dueDate && r.dueDate < window.origin)
              .length
          : 0;
        const highestNamedSerial = allRows.reduce((max, row) => {
          const match = /-\s*(\d+)\s*$/.exec(row.name);
          return match ? Math.max(max, Number(match[1])) : max;
        }, 0);
        // Cycle suffixes identify the next cycle. Counting task rows here makes
        // frequency 2/3 assets jump ahead because each cycle has multiple tasks.
        const nextSerial = Math.max(highestNamedSerial + 1, previous + 1, 1);
        targets.push({ site, requested, occupied, previous, nextSerial });
      }

      // A count is a target, including previously claimed slots. Legacy category
      // totals are shared round-robin, whereas countsByType applies to each site.
      const categoryTotals = new Map<string, number>();
      const byCategory = manual && !manual.byType;
      const candidates = targets.flatMap((target) =>
        target.requested.map((slot, index) => ({ target, slot, index })),
      );
      if (byCategory) candidates.sort((a, b) => a.index - b.index);
      const latest = new Map<number, Date>();
      for (const { target, slot, index } of candidates) {
        const { site, occupied, previous } = target;
        const { src, category, assetId } = site;
        if (manual) {
          const used = byCategory ? (categoryTotals.get(category) ?? 0) : index;
          if (used >= manual.counts.get(byCategory ? category : site.type)!)
            continue;
          if (byCategory) categoryTotals.set(category, used + 1);
        }
        latest.set(assetId, slot.due);
        if (occupied.has(slot.id)) {
          // A legacy row can reserve capacity but only an exact generated
          // identity in the requested schedule can be claimed by this retry.
          const row = unassigned.get(slot.id);
          if (
            row?.task_field_03 === assetId &&
            row.task_field_01 === slot.period &&
            row.task_field_04 === slot.occurrence
          )
            recover.add(slot.id);
          continue;
        }
        const base = src.name.replace(/\s*-\s*\d+$/, "").trim();
        const dueDate = new Date(slot.due);
        if (mode !== "remaining") dueDate.setHours(12);
        const serial =
          mode === "remaining" ? target.nextSerial++ : previous + slot.sequence;
        pending.push({
          category,
          data: {
            id: slot.id,
            clientId,
            assignmentId,
            name: base + " -" + serial,
            status: "pending",
            dueDate,
            priority: overridePriority ?? src.priority,
            idealDurationMinutes: src.idealDurationMinutes,
            completionLink: src.completionLink,
            email: src.email,
            password: src.password,
            username: src.username,
            notes: src.notes,
            // Keep templateSiteAssetId null as before. QC and Renewal treat linked
            // tasks as source assets. These existing spare fields belong to task_dep_.
            task_field_03: assetId,
            task_field_01: slot.period,
            task_field_04: slot.occurrence,
          },
        });
      }

      if (latest.size) {
        const dueDate = new Date(
          Math.max(...[...latest.values()].map((d) => +d)),
        );
        const platforms = new Set(
          sites
            .filter(
              (s) =>
                s.type === "web2_site" &&
                existing.communications.has(s.assetId),
            )
            .map((s) => communicationLabel(s, "")),
        );
        for (const { site } of targets) {
          const { assetId, src } = site;
          if (!latest.has(assetId)) continue;
          // Communication IDs span renewals. Never claim a previous window's row.
          const id = taskKey(COMMUNICATION_PREFIX, site);
          const row = unassigned.get(id);
          const due = row?.dueDate && day(row.dueDate);
          if (
            row?.task_field_03 === assetId &&
            due &&
            due >= window.origin &&
            due <= window.end &&
            (manual || (mode === "auto" ? due <= today : due > today))
          ) {
            recover.add(id);
          }
          if (manual) continue;
          const label = communicationLabel(
            site,
            src.name.replace(/\s*-\s*\d+$/, "").trim(),
          );
          if (!label || existing.communications.has(assetId)) continue;
          const web = site.type === "web2_site";
          if (web && platforms.has(label)) continue;
          if (web) platforms.add(label);
          pending.push({
            category: SOCIAL,
            data: {
              id,
              clientId,
              assignmentId,
              task_field_03: assetId,
              name: label + " - " + SOCIAL,
              status: "pending",
              dueDate,
              priority: overridePriority ?? (web ? "medium" : src.priority),
              completionLink: src.completionLink,
              email: src.email,
              password: src.password,
              username: src.username,
              notes: web ? undefined : src.notes,
              idealDurationMinutes: web ? src.idealDurationMinutes : undefined,
            },
          });
        }
      }

      const needsAssignment = pending.length > 0 || recover.size > 0;
      const assignedTo = needsAssignment
        ? await (mode === "remaining"
            ? remainingAgent(tx, clientId, body.assigneeId)
            : activeAgent(tx, actorId))
        : null;
      if (needsAssignment && !assignedTo) {
        throw new AssignmentPending(
          "Assignment Pending. No active assignee is available. Retry with an active account.",
        );
      }
      const tasks = assignedTo ? await insert(tx, pending, assignedTo.id) : [];
      // Recheck the owner in the UPDATE itself in case a different distribution
      // workflow assigned the task between our read and this write.
      let recovered: { id: string; dueDate: Date | null }[] = [];
      try {
        if (recover.size) {
          recovered = await tx.task.updateManyAndReturn({
            where: {
              id: { in: [...recover] },
              clientId,
              assignmentId,
              templateSiteAssetId: null,
              assignedToId: null,
              status: "pending",
              completedAt: null,
            },
            data: { assignedToId: assignedTo.id },
            select: { id: true, dueDate: true },
          });
        }
        if (assignedTo)
          await recordAssignments(
            tx,
            clientId,
            client.name,
            actorId,
            assignedTo,
            [...tasks, ...recovered],
          );
      } catch (error) {
        throw new AssignmentPending(
          "Assignment Pending. No changes were saved. Retry generation.",
          503,
          error,
        );
      }
      const assigned = tasks.length + recovered.length;
      const outcome = tasks.length
        ? "created"
        : recovered.length
          ? "recovered"
          : latest.size
            ? "already_created"
            : "no_eligible_tasks";
      const message = assigned
        ? [
            tasks.length && `Created ${tasks.length} task(s).`,
            recovered.length &&
              `Recovered ${recovered.length} unassigned task(s).`,
            `Assigned ${assigned} to ${assignedTo.name || "the selected user"}.`,
          ]
            .filter(Boolean)
            .join(" ")
        : latest.size
          ? "Already Created. The requested posting tasks already exist."
          : "No Eligible Tasks. No approved assets have scheduled postings in this selection.";
      return {
        outcome,
        message,
        assigned,
        recovered: recovered.length,
        tasks,
        created: tasks.length,
        assignmentId,
        assignedTo,
        ...(mode === "auto" && {
          cutoff: today < window.end ? today : window.end,
          scheduleCount: tasks.length,
        }),
        cadence: "Active 30-day posting periods and fixed category milestones",
      };
    },
    { isolationLevel: "ReadCommitted", maxWait: 10000, timeout: 30000 },
  );
}

export async function postingResponse(req: Request, mode: Mode) {
  try {
    const body = await req.json();
    if (!body?.clientId) throw new PostingError("clientId is required");
    // Same effective identity (including impersonation) as /api/auth/me and
    // the dashboard. Auto/Manual must not trust a client-supplied user ID.
    const { getAuthUser } = await import("./getAuthUser");
    const actor = await getAuthUser();
    const result = await generate(mode, body, actor?.id);
    return NextResponse.json(result, { status: result.created ? 201 : 200 });
  } catch (error) {
    if (error instanceof AssignmentPending) {
      if (error.cause)
        console.error("Data Entry assignment failed", error.cause);
      return NextResponse.json(
        {
          outcome: "assignment_pending",
          message: error.message,
          created: 0,
          recovered: 0,
          assigned: 0,
          tasks: [],
        },
        { status: error.status },
      );
    }
    if (error instanceof PostingError)
      return NextResponse.json(
        { message: error.message },
        { status: error.status },
      );
    console.error("Data Entry posting generation failed", error);
    return NextResponse.json(
      { message: "Failed to generate posting tasks." },
      { status: 500 },
    );
  }
}

export async function preview(req: Request) {
  const params = new URL(req.url).searchParams;
  const clientId = params.get("clientId");
  if (!clientId)
    return NextResponse.json(
      { message: "clientId is required" },
      { status: 400 },
    );
  try {
    const { sites, assignmentId } = await sources(
      prisma,
      clientId,
      params.get("templateId") ?? undefined,
    );
    const rows = await history(prisma, clientId, assignmentId);
    const indexed = indexHistory(rows, sites);
    const byType: Record<string, number> = {};
    const progressByType: Record<
      string,
      {
        generated: number;
        nextSequence: string | null;
        min: number;
        max: number;
      }
    > = {};
    for (const site of sites) {
      byType[site.type] = (byType[site.type] ?? 0) + 1;
      const generated = indexed.postings.get(site.assetId)?.length ?? 0;
      const progress = (progressByType[site.type] ??= {
        generated: 0,
        nextSequence: null,
        min: Infinity,
        max: 0,
      });
      progress.generated += generated;
      const nextSequence = generated + 1;
      progress.min = Math.min(progress.min, nextSequence);
      progress.max = Math.max(progress.max, nextSequence);
    }
    for (const progress of Object.values(progressByType)) {
      progress.nextSequence =
        progress.min === progress.max
          ? `#${progress.min}`
          : `#${progress.min}–#${progress.max}`;
      delete (progress as Partial<typeof progress>).min;
      delete (progress as Partial<typeof progress>).max;
    }
    return NextResponse.json({ byType, progressByType });
  } catch (error) {
    if (error instanceof PostingError && error.status === 404)
      return NextResponse.json({ byType: {}, progressByType: {} });
    throw error;
  }
}
