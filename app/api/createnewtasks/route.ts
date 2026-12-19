// app/api/createnewtasks/route.ts
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { type NextRequest, NextResponse } from "next/server";
import type { TaskPriority, TaskStatus } from "@prisma/client";
import prisma from "@/lib/prisma";
import { activeTemplateAssetsWhere } from "@/lib/template-site-assets";
import { resolveIdealDurationDynamic } from "@/utils/resolve-ideal-duration";
import { getRuntimeTaskDurationConfig } from "@/app/api/settings/task-duration/config";
import { getDefaultCategoryBySlug, normalizeAssetTypeSlug } from "@/lib/asset-types";
import { fetchAssetTypeMap, resolveCategoryFromMap } from "@/lib/asset-types.server";


// Category mapping mirrors posting-task logic
const CATEGORY_BY_ASSET_TYPE: Record<string, string> = {
  // Posting categories: social_site + other_asset -> Social Activity; web2_site -> Blog Posting
  social_site: "Social Activity",
  web2_site: "Blog Posting",
  other_asset: "Social Activity",
};

// Node 18+ has global crypto.randomUUID()
const makeId = () =>
  `task_${Date.now()}_${
    globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2)
  }`;

function safeErr(err: unknown) {
  const anyErr = err as any;
  return {
    name: anyErr?.name ?? null,
    code: anyErr?.code ?? null,
    message: anyErr?.message ?? String(anyErr),
    meta: anyErr?.meta ?? null,
  };
}

function fail(stage: string, err: unknown, http = 500) {
  const e = safeErr(err);
  console.error(`[create-manual-tasks] ${stage} ERROR:`, err);
  return NextResponse.json(
    { message: "Internal Server Error", stage, error: e },
    { status: http }
  );
}

const POSTING_TYPES = ["social_site", "web2_site", "other_asset"];

const dueDateKey = (value: Date) =>
  `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, "0")}-${String(value.getUTCDate()).padStart(2, "0")}`;

// GET: list template site assets (sub-sites) for the client's latest assignment
export async function GET(req: NextRequest) {
  try {
    const clientId = req.nextUrl.searchParams.get("clientId");
    if (!clientId) {
      return NextResponse.json({ message: "clientId is required" }, { status: 400 });
    }

    const assignment = await prisma.assignment.findFirst({
      where: { clientId },
      orderBy: { assignedAt: "desc" },
      select: { templateId: true },
    });

    if (!assignment?.templateId) {
      return NextResponse.json({ assets: [] }, { status: 200 });
    }

    const assets = await prisma.templateSiteAsset.findMany({
      where: { ...activeTemplateAssetsWhere, templateId: assignment.templateId },
      select: {
        id: true,
        name: true,
        url: true,
        type: true,
        defaultPostingFrequency: true,
      },
      orderBy: [{ type: "asc" }, { name: "asc" }],
    });

    return NextResponse.json(
      {
        assets: assets.map((a) => ({
          id: a.id,
          name: a.name,
          url: a.url,
          type: a.type,
          postingFrequency: Number(a.defaultPostingFrequency ?? 0),
          // Every site can be selected manually, including 0-frequency ones
          eligible: true,
        })),
      },
      { status: 200 }
    );
  } catch (err) {
    return fail("GET.catch", err);
  }
}

// POST: create manual tasks
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const clientId: string | undefined = body?.clientId;
    const dueDateRaw: string | undefined = body?.dueDate;
    const siteAssetTypesRaw: string[] | undefined = body?.siteAssetTypes;
    // Optional: restrict creation to specific sub-sites
    const templateSiteAssetIds: number[] | null = Array.isArray(body?.templateSiteAssetIds)
      ? body.templateSiteAssetIds
          .map((id: unknown) => Number(id))
          .filter((id: number) => Number.isInteger(id))
      : null;

    console.log("[create-manual-tasks] Incoming:", {
      clientId,
      dueDateRaw,
      siteAssetTypesRaw,
    });

    // Validation
    if (!clientId) {
      return NextResponse.json(
        { message: "clientId is required" },
        { status: 400 }
      );
    }

    if (!dueDateRaw) {
      return NextResponse.json(
        { message: "dueDate is required" },
        { status: 400 }
      );
    }

    if (!siteAssetTypesRaw || siteAssetTypesRaw.length === 0) {
      return NextResponse.json(
        { message: "At least one site asset type must be selected" },
        { status: 400 }
      );
    }

    const baseDueDate = new Date(dueDateRaw);

    if (Number.isNaN(baseDueDate.getTime())) {
      return NextResponse.json(
        { message: "Invalid dueDate format" },
        { status: 400 }
      );
    }

    const assetTypeMap = await fetchAssetTypeMap();
    const allowedTypes = new Set(assetTypeMap.keys());
    const fallbackCategoryMap = getDefaultCategoryBySlug();
    const resolveCategoryFromType = (assetType: string) =>
      resolveCategoryFromMap(
        assetType,
        CATEGORY_BY_ASSET_TYPE,
        assetTypeMap,
        fallbackCategoryMap,
        "Social Asset Creation"
      );
    const siteAssetTypes = Array.from(
      new Set(
        siteAssetTypesRaw
          .map((type) => normalizeAssetTypeSlug(String(type)))
          .filter((type) => allowedTypes.has(type))
      )
    );

    if (siteAssetTypes.length === 0) {
      return NextResponse.json(
        {
          message: "Invalid site asset types. Please check configured asset types.",
        },
        { status: 400 }
      );
    }

    // DB preflight
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch (e) {
      return fail("POST.db-preflight", e);
    }

    // Verify client exists
    const client = await prisma.client.findUnique({
      where: { id: clientId },
      select: {
        id: true,
        name: true,
      },
    });

    if (!client) {
      return NextResponse.json(
        { message: "Client not found" },
        { status: 404 }
      );
    }

    // Find assignment for this client
    const assignment = await prisma.assignment.findFirst({
      where: { clientId },
      orderBy: { assignedAt: "desc" },
      select: { id: true, templateId: true },
    });

    if (!assignment) {
      return NextResponse.json(
        {
          message:
            "No existing assignment found for this client. Please create an assignment first.",
        },
        { status: 404 }
      );
    }

    // Ensure category helper (matches posting tasks logic)
    const ensureCategory = async (name: string) => {
      const found = await prisma.taskCategory.findFirst({
        where: { name },
        select: { id: true, name: true },
      });
      if (found) return found;
      try {
        return await prisma.taskCategory.create({
          data: { name },
          select: { id: true, name: true },
        });
      } catch (e) {
        const again = await prisma.taskCategory.findFirst({
          where: { name },
          select: { id: true, name: true },
        });
        if (again) return again;
        throw e;
      }
    };

    // Ensure categories exist for selected asset types
    const neededCategories = Array.from(
      new Set(siteAssetTypes.map((t) => resolveCategoryFromType(t)))
    );
    const ensured = await Promise.all(neededCategories.map((name) => ensureCategory(name)));
    const categoryIdByName = new Map<string, string>();
    ensured.forEach((cat) => categoryIdByName.set(cat.name, cat.id));

    // Load template assets for selected types
    if (!assignment.templateId) {
      return NextResponse.json(
        { message: "Assignment has no templateId; cannot resolve template assets" },
        { status: 400 }
      );
    }

    const templateAssets = await prisma.templateSiteAsset.findMany({
      where: {
        ...activeTemplateAssetsWhere,
        templateId: assignment.templateId,
        type: { in: siteAssetTypes as any },
        ...(templateSiteAssetIds ? { id: { in: templateSiteAssetIds } } : {}),
      },
      select: {
        id: true,
        name: true,
        type: true,
        defaultIdealDurationMinutes: true,
        defaultPostingFrequency: true,
      },
    });

    console.log("[create-manual-tasks] Template assets fetched:", templateAssets.length);

    if (!templateAssets.length) {
      return NextResponse.json(
        {
          message: "No template site assets found for the selected posting types.",
          created: 0,
          tasks: [],
        },
        { status: 200 }
      );
    }

    // Build payloads with proper category mapping
    const eligibleAssets = templateAssets.filter((asset) => {
      const isPostingType = POSTING_TYPES.includes(asset.type as string);
      const postingFreq = Number(asset.defaultPostingFrequency ?? 0);
      // Sites picked explicitly in the UI are always created, even with 0 frequency.
      if (!templateSiteAssetIds && isPostingType && postingFreq <= 0) {
        console.log("[create-manual-tasks] Skipping asset with 0 frequency:", {
          assetId: asset.id,
          assetType: asset.type,
          defaultPostingFrequency: asset.defaultPostingFrequency,
        });
        return false;
      }
      return true;
    });

    if (eligibleAssets.length === 0) {
      return NextResponse.json(
        { message: "No tasks to create", created: 0, tasks: [] },
        { status: 200 }
      );
    }

    const created = await prisma.$transaction(async (tx) => {
      // Serialize manual creation per client so concurrent requests cannot
      // assign the same date-cycle number.
      await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${"manual-posting:" + clientId}, 0))`;
      const results = [];
      for (const asset of eligibleAssets) {
        const assetType = asset.type as string;
        const categoryName = resolveCategoryFromType(assetType);
        const categoryId = categoryIdByName.get(categoryName);
        if (!categoryId) {
          console.warn(`[create-manual-tasks] Category not found for: ${categoryName}`);
          continue;
        }

        const label = (asset.name || asset.type || "Task")
          .replace(/\s*-\s*\d+\s*$/, "")
          .replace(/\s*Task\s*$/i, "")
          .trim();
        const existingForAsset = await tx.task.findMany({
          where: {
            assignmentId: assignment.id,
            categoryId,
            OR: [{ templateSiteAssetId: asset.id }, { task_field_03: asset.id }],
          },
          select: { id: true, name: true, dueDate: true },
          orderBy: [{ dueDate: "asc" }, { id: "asc" }],
        });
        const numberedForAsset = existingForAsset.filter((task) => /-\s*\d+\s*$/.test(task.name));
        const dateKeys = Array.from(new Set([
          ...numberedForAsset.flatMap((task) => task.dueDate ? [dueDateKey(task.dueDate)] : []),
          dueDateKey(baseDueDate),
        ])).sort();
        const sequenceByDate = new Map(dateKeys.map((key, index) => [key, index + 1]));

        // Keep stored names in chronological order when a task is inserted
        // between already scheduled dates. Older "Manual ..." names for this
        // asset are normalized at the same time.
        for (const task of numberedForAsset) {
          if (!task.dueDate) continue;
          const sequence = sequenceByDate.get(dueDateKey(task.dueDate));
          const taskName = `${label} Task -${sequence}`;
          if (task.name !== taskName) {
            await tx.task.update({ where: { id: task.id }, data: { name: taskName } });
          }
        }

        const sequence = sequenceByDate.get(dueDateKey(baseDueDate))!;
        const taskName = `${label} Task -${sequence}`;
        const durationCategory = categoryName.includes("Social") ? "Social Activity" : "Blog Posting";
        const idealDuration = resolveIdealDurationDynamic(
          taskName,
          durationCategory,
          getRuntimeTaskDurationConfig()
        );
        console.log("[create-manual-tasks] Creating task:", {
          assetId: asset.id,
          assetType: asset.type,
          categoryName,
          taskName,
        });

        results.push(await tx.task.create({
          data: {
            id: makeId(),
            name: taskName,
            status: "pending" as TaskStatus,
            priority: "medium" as TaskPriority,
            dueDate: baseDueDate,
            assignment: { connect: { id: assignment.id } },
            client: { connect: { id: clientId } },
            category: { connect: { id: categoryId } },
            templateSiteAsset: { connect: { id: asset.id } },
            idealDurationMinutes: idealDuration ?? asset.defaultIdealDurationMinutes ?? undefined,
          },
          select: {
            id: true,
            name: true,
            status: true,
            priority: true,
            createdAt: true,
            dueDate: true,
            idealDurationMinutes: true,
            assignment: { select: { id: true } },
            category: { select: { id: true, name: true } },
            templateSiteAsset: { select: { id: true, name: true, type: true } },
          },
        }));
      }
      return results;
    });

    console.log("[create-manual-tasks] Created:", created.length);

    return NextResponse.json(
      {
        message: `Created ${created.length} manual posting task(s)`,
        created: created.length,
        skipped: 0,
        assignmentId: assignment.id,
        tasks: created,
        runtime: "nodejs",
      },
      { status: 201 }
    );
  } catch (err) {
    console.log("[create-manual-tasks] Error:", err);
    return fail("POST.catch", err);
  }
}
