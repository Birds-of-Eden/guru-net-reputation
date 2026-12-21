import { type NextRequest, NextResponse } from "next/server";
import { lockPostingClient } from "@/lib/data-entry-generation";
import prisma from "@/lib/prisma";
import { activeTemplateAssetsWhere } from "@/lib/template-site-assets";
import { resolveIdealDurationDynamic } from "@/utils/resolve-ideal-duration";
import { getRuntimeTaskDurationConfig } from "@/app/api/settings/task-duration/config";
import { getDefaultCategoryBySlug } from "@/lib/asset-types";
import { manualPostingType, manualPostingTypes } from "@/lib/manual-posting";
import { loadRequiredFrequencies, postsPerMonth } from "@/lib/posting-schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const error = (message: string, status = 400) =>
  NextResponse.json({ message }, { status });

async function loadSites(clientId: string, ids?: number[]) {
  const assignment = await prisma.assignment.findFirst({
    where: { clientId },
    orderBy: { assignedAt: "desc" },
    select: { id: true, templateId: true },
  });
  if (!assignment?.templateId) return [];

  const assets = await prisma.templateSiteAsset.findMany({
    where: {
      ...activeTemplateAssetsWhere,
      templateId: assignment.templateId,
      type: { in: manualPostingTypes.map((option) => option.value) },
      assetType: { isActive: true },
      ...(ids && { id: { in: ids } }),
    },
    select: {
      id: true, name: true, url: true, type: true,
      defaultPostingFrequency: true,
      defaultIdealDurationMinutesForPosting: true,
      assetType: { select: { categoryName: true } },
    },
    orderBy: [{ type: "asc" }, { name: "asc" }],
  });
  const assetIds = assets.map((asset) => asset.id);
  const [required, tasks] = await Promise.all([
    loadRequiredFrequencies(assetIds, assignment.id),
    prisma.task.findMany({
      where: {
        assignmentId: assignment.id,
        OR: [{ clientId }, { clientId: null }],
        templateSiteAssetId: { in: assetIds },
      },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      select: {
        templateSiteAssetId: true, status: true, category: { select: { name: true } },
        priority: true, completionLink: true, email: !!ids, password: !!ids,
        username: !!ids, notes: !!ids,
      },
    }),
  ]);
  const defaults = getDefaultCategoryBySlug();
  return assets.map((asset) => {
    const category = manualPostingType(asset.type)!.category;
    // Match the assignment generator's creation categories, including older defaults.
    const source = tasks.find((task) => {
      const name = task.category?.name;
      return task.templateSiteAssetId === asset.id && name &&
        !manualPostingTypes.some((option) => option.category === name) &&
        (name === defaults[asset.type] || name === asset.assetType.categoryName || name === "Asset Creation");
    });
    const postingFrequency = postsPerMonth(required, asset.id, asset.defaultPostingFrequency);
    const qcApproved = source?.status === "qc_approved";
    return {
      assignmentId: assignment.id, asset, category, source,
      postingFrequency, qcApproved, eligible: qcApproved && postingFrequency > 0,
    };
  });
}

export async function GET(req: NextRequest) {
  try {
    const clientId = req.nextUrl.searchParams.get("clientId");
    if (!clientId) return error("clientId is required");
    const sites = await loadSites(clientId);
    return NextResponse.json({
      assets: sites.map(({ asset, postingFrequency, qcApproved, eligible }) => ({
        id: asset.id, name: asset.name, type: asset.type, url: asset.url,
        postingFrequency, qcApproved, eligible,
      })),
    });
  } catch (err) {
    console.error("[manual-posting] load failed", err);
    return error("Could not load posting sites", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { clientId, dueDate, siteAssetTypes, templateSiteAssetIds } = await req.json();
    if (typeof clientId !== "string" || !clientId) return error("clientId is required");
    if (!Array.isArray(templateSiteAssetIds) || !templateSiteAssetIds.length ||
        !templateSiteAssetIds.every(Number.isInteger) ||
        !Array.isArray(siteAssetTypes) || !siteAssetTypes.length ||
        !siteAssetTypes.every((type) => manualPostingType(type))) {
      return error("Select valid posting sites");
    }
    const day = new Date(dueDate);
    if (typeof dueDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) ||
        !Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== dueDate) {
      return error("Choose a valid due date");
    }

    const ids = [...new Set<number>(templateSiteAssetIds)];
    const sites = await loadSites(clientId, ids);
    if (sites.length !== ids.length ||
        sites.some(({ asset, eligible }) => !eligible || !siteAssetTypes.includes(asset.type))) {
      return error("Select only QC-approved sites with a positive posting frequency for this client.");
    }

    const assignmentId = sites[0].assignmentId;
    const month = day.toLocaleString("en-US", { month: "long", timeZone: "UTC" });
    const config = getRuntimeTaskDurationConfig();
    const tasks = await prisma.$transaction(async (tx) => {
      await lockPostingClient(tx, clientId);
      const existing = await tx.task.findMany({
        where: {
          assignmentId,
          dueDate: { gte: day, lt: new Date(day.getTime() + 86400000) },
          category: { is: { name: { in: ["Social Activity", "Blog Posting"] } } },
        },
        select: { templateSiteAssetId: true, task_field_03: true, completionLink: true, category: { select: { name: true } } },
      });
      const scheduled = new Set(existing.map((row) => row.templateSiteAssetId ?? row.task_field_03));
      // Older regular postings only retained the source link.
      const pending = sites.filter(({ asset, source, category }) =>
        !scheduled.has(asset.id) && !existing.some((row) =>
          row.templateSiteAssetId == null && row.task_field_03 == null &&
          row.category?.name === category && row.completionLink &&
          row.completionLink === source?.completionLink
        )
      );
      if (!pending.length) return [];

      const categories = new Map<string, string>();
      for (const name of [...new Set(pending.map((site) => site.category))].sort()) {
        const category = await tx.taskCategory.upsert({
          where: { name }, create: { name }, update: {}, select: { id: true },
        });
        categories.set(name, category.id);
      }
      return tx.task.createManyAndReturn({
        data: pending.map(({ asset, category, source }) => ({
          id: `task_dem_${crypto.randomUUID()}`,
          name: `Manual Task ${month} - ${asset.name}`,
          assignmentId, clientId, categoryId: categories.get(category)!,
          // Like generated postings, keep the site ID outside the creation-task relation.
          task_field_03: asset.id,
          status: "pending" as const,
          priority: source!.priority,
          dueDate: day,
          idealDurationMinutes: asset.defaultIdealDurationMinutesForPosting > 0
            ? asset.defaultIdealDurationMinutesForPosting
            : resolveIdealDurationDynamic(asset.name, category, config),
          completionLink: source!.completionLink, email: source!.email,
          password: source!.password, username: source!.username, notes: source!.notes,
        })),
        select: { id: true, name: true, categoryId: true, dueDate: true, status: true },
      });
    });
    return NextResponse.json({
      assignmentId, created: tasks.length, skipped: sites.length - tasks.length, tasks,
    }, { status: tasks.length ? 201 : 200 });
  } catch (err) {
    console.error("[manual-posting] create failed", err);
    return error("Could not create posting tasks", 500);
  }
}
