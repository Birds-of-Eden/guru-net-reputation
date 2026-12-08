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
    const payloads: Array<{
      id: string;
      name: string;
      status: TaskStatus;
      priority: TaskPriority;
      dueDate: string;
      assignment: { connect: { id: string } };
      client: { connect: { id: string } };
      category: { connect: { id: string } };
      templateSiteAsset: { connect: { id: number } };
      idealDurationMinutes?: number | null;
    }> = [];

    for (const asset of templateAssets) {
      const assetType = asset.type as string;
      const isPostingType = POSTING_TYPES.includes(assetType);
      const postingFreq = Number(asset.defaultPostingFrequency ?? 0);
      // Sites picked explicitly in the UI are always created, even with 0 frequency
      if (!templateSiteAssetIds && isPostingType && postingFreq <= 0) {
        console.log("[create-manual-tasks] Skipping asset with 0 frequency:", {
          assetId: asset.id,
          assetType,
          defaultPostingFrequency: asset.defaultPostingFrequency,
        });
        continue;
      }

      // Determine category based on asset type (matches posting tasks)
      const categoryName = resolveCategoryFromType(assetType);
      const categoryId = categoryIdByName.get(categoryName);

      if (!categoryId) {
        console.warn(`[create-manual-tasks] Category not found for: ${categoryName}`);
        continue;
      }

      // Find existing tasks for this asset to determine next number
      const label = asset.name || asset.type || "Task";
      const prefix = `Manual ${label} Task -`;
      
      const existingForAsset = await prisma.task.findMany({
        where: {
          assignmentId: assignment.id,
          templateSiteAssetId: asset.id,
          name: { startsWith: prefix },
        },
        select: { name: true },
      });

      const nums = existingForAsset
        .map((t) => {
          const m = t.name.match(/-\s*(\d+)\s*$/);
          return m ? Number(m[1]) : null;
        })
        .filter((n): n is number => typeof n === "number" && !Number.isNaN(n));
      
      const next = nums.length ? Math.max(...nums) + 1 : 1;
      const taskName = `${prefix}${next}`;

      console.log("[create-manual-tasks] Creating task:", {
        assetId: asset.id,
        assetType: asset.type,
        categoryName,
        taskName,
      });

      // Resolve ideal duration dynamically (matches posting tasks)
      // Map category names to the expected types for the duration function
      const durationCategory = categoryName.includes("Social") ? "Social Activity" : "Blog Posting";
      const idealDuration = resolveIdealDurationDynamic(
        taskName,
        durationCategory,
        getRuntimeTaskDurationConfig()
      );

      payloads.push({
        id: makeId(),
        name: taskName,
        status: "pending" as TaskStatus,
        priority: "medium" as TaskPriority,
        dueDate: baseDueDate.toISOString(),
        assignment: { connect: { id: assignment.id } },
        client: { connect: { id: clientId } },
        category: { connect: { id: categoryId } },
        templateSiteAsset: { connect: { id: asset.id } },
        idealDurationMinutes: idealDuration ?? asset.defaultIdealDurationMinutes ?? undefined,
      });
    }

    console.log("[create-manual-tasks] Payload count:", payloads.length);

    if (payloads.length === 0) {
      return NextResponse.json(
        { message: "No tasks to create", created: 0, tasks: [] },
        { status: 200 }
      );
    }

    // Create tasks in a transaction
    const created = await prisma.$transaction((tx) =>
      Promise.all(
        payloads.map((data) =>
          tx.task.create({
            data,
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
          })
        )
      )
    );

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
