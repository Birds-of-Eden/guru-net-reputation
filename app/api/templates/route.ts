// app/api/templates/route.ts

import { type NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { activeTemplateAssets } from "@/lib/template-site-assets";
import { postingCycleFromInput } from "@/lib/posting-cycle";
import { normalizeAssetTypeSlug } from "@/lib/asset-types";
import { fetchAssetTypeMap } from "@/lib/asset-types.server";
import { getAuthUser } from "@/lib/getAuthUser";
import {
  isTemplateStatus,
  normalizeTemplateStatus,
} from "@/lib/template-status";

// --- Helpers -----------------------------------------------------------------

/** Minimal template snapshot for logging */
const sanitizeTemplate = (t: any) => {
  if (!t) return t;
  return {
    id: t.id,
    name: t.name,
    description: t.description ?? null,
    status: t.status ?? null,
    packageId: t.packageId ?? null,
    counts: t._count
      ? {
          sitesAssets: t._count.sitesAssets ?? 0,
          templateTeamMembers: t._count.templateTeamMembers ?? 0,
          assignments: t._count.assignments ?? 0,
        }
      : undefined,
  };
};

/** Safe int parse with lower-bound */
const clampInt = (val: any, fallback: number, min = 1) => {
  const n = Number.parseInt(String(val), 10);
  if (!Number.isFinite(n) || Number.isNaN(n)) return fallback;
  return Math.max(min, n);
};

const normalizePostingDuration = (val: any) => {
  if (val === null || val === undefined || String(val).trim() === "") return null;
  const n = Number.parseInt(String(val), 10);
  if (!Number.isFinite(n) || Number.isNaN(n) || n <= 0) return null;
  return n;
};

/** Deduplicate by (type, name) to avoid accidental duplicates in payload */
const dedupeByTypeAndName = <T extends { type: string; name: string }>(items: T[]) => {
  const seen = new Set<string>();
  return items.filter((it) => {
    const key = `${it.type}::${it.name.trim().toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

// --- Route: POST /api/templates ----------------------------------------------

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const packageId = searchParams.get("packageId")?.trim() || undefined;
    const status = searchParams.get("status")?.trim() || undefined;

    const templates = await prisma.template.findMany({
      where: {
        ...(packageId ? { packageId } : {}),
        ...(status && isTemplateStatus(status) ? { status } : {}),
      },
      include: {
        package: { select: { id: true, name: true } },
        sitesAssets: {
          ...activeTemplateAssets,
          include: { assetType: { select: { slug: true, label: true } } },
        },
        templateTeamMembers: {
          include: {
            agent: { select: { id: true, name: true, email: true } },
            team: { select: { id: true, name: true } },
          },
        },
        _count: {
          select: {
            sitesAssets: activeTemplateAssets,
            templateTeamMembers: true,
            assignments: true,
          },
        },
      },
      orderBy: { name: "asc" },
    });

    return NextResponse.json(templates);
  } catch (error) {
    console.error("Error fetching templates:", error);
    return NextResponse.json(
      {
        message: "Failed to fetch templates",
        error:
          process.env.NODE_ENV === "development"
            ? (error as any)?.message
            : undefined,
      },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const currentUser = await getAuthUser();
    const currentUserRole =
      typeof currentUser?.role === "string"
        ? currentUser.role
        : currentUser?.role?.name;
    const {
      name,
      description,
      status = "draft",
      packageId,
      sitesAssets = [],
      teamMembers = [],
      actorId: actorIdInBody,
    } = body;

    const actorId =
      actorIdInBody || (request.headers.get("x-actor-id") as string) || null;

    if (!name?.trim() || !packageId?.trim()) {
      return NextResponse.json(
        { message: "Template name and package ID are required" },
        { status: 400 }
      );
    }

    const assetTypeMap = await fetchAssetTypeMap();
    if (!assetTypeMap.size) {
      return NextResponse.json(
        { message: "No asset types configured. Seed AssetType first." },
        { status: 500 }
      );
    }

    const fallbackType =
      assetTypeMap.has("other_asset")
        ? "other_asset"
        : assetTypeMap.keys().next().value;

    const normalizedStatus = normalizeTemplateStatus(status);
    if (
      (currentUserRole === "am" || currentUserRole === "am_ceo") &&
      (normalizedStatus === "approved" || normalizedStatus === "rejected")
    ) {
      return NextResponse.json(
        { message: "AM users cannot mark templates as approved or rejected." },
        { status: 403 },
      );
    }

    const normalizedAssets = dedupeByTypeAndName(
      (sitesAssets as any[]).filter((a) => a?.name && String(a.name).trim())
    ).map((asset: any) => {
      const normalizedType = normalizeAssetTypeSlug(
        String(asset.type ?? fallbackType)
      );
      return { asset, normalizedType };
    });

    const invalidTypes = normalizedAssets
      .filter((a) => !a.normalizedType || !assetTypeMap.has(a.normalizedType))
      .map((a) => a.normalizedType || String(a.asset?.type ?? ""))
      .filter(Boolean);

    if (invalidTypes.length > 0) {
      return NextResponse.json(
        {
          message: "Invalid site asset type(s) provided",
          invalidTypes: Array.from(new Set(invalidTypes)),
        },
        { status: 400 }
      );
    }

    // Normalize and validate site assets (dynamic)
    const validSitesAssets = normalizedAssets.map(({ asset, normalizedType }) => ({
      type: normalizedType,
      name: String(asset.name).trim(),
      url: asset.url?.trim() || null,
      description: asset.description?.trim() || null,
      isRequired: Boolean(asset.isRequired),
      defaultPostingFrequency: clampInt(asset.defaultPostingFrequency, 3, 0),
      ...postingCycleFromInput(asset),
      defaultIdealDurationMinutes: clampInt(asset.defaultIdealDurationMinutes, 30, 1),
      defaultIdealDurationMinutesForPosting: normalizePostingDuration(
        asset.defaultIdealDurationMinutesForPosting
      ),
    }));

    // Normalize team members (if provided)
    const validTeamMembers = (teamMembers as any[])
      .filter((member) => member?.agentId && member?.role)
      .map((member) => ({
        agentId: String(member.agentId),
        role: String(member.role).trim(),
        teamId:
          member.teamId && member.teamId !== "none" ? String(member.teamId) : null,
        assignedDate: new Date(),
      }));

    const created = await prisma.$transaction(async (tx) => {
      const newTemplate = await tx.template.create({
        data: {
          name: name.trim(),
          description: description?.trim() || null,
          status: normalizedStatus,
          packageId,
          sitesAssets: { create: validSitesAssets },
          templateTeamMembers: { create: validTeamMembers },
        },
        include: {
          package: true,
          sitesAssets: {
            ...activeTemplateAssets,
            include: { assetType: { select: { slug: true, label: true } } },
          },
          templateTeamMembers: {
            include: {
              agent: { select: { id: true, name: true, email: true } },
              team: { select: { id: true, name: true } },
            },
          },
          _count: {
            select: {
              sitesAssets: activeTemplateAssets,
              templateTeamMembers: true,
              assignments: true,
            },
          },
        },
      });

      // Audit log
      await tx.activityLog.create({
        data: {
          id: crypto.randomUUID(),
          entityType: "Template",
          entityId: newTemplate.id,
          userId: actorId,
          action: "create",
          timestamp: new Date(),
          details: sanitizeTemplate(newTemplate),
        },
      });

      return newTemplate;
    });

    return NextResponse.json(created, { status: 201 });
  } catch (error: any) {
    console.error("Error creating template:", error);

    if (error instanceof Error) {
      if (error.message.includes("Invalid value for argument `type`")) {
        return NextResponse.json(
          { message: "Invalid site asset type provided", error: error.message },
          { status: 400 }
        );
      }
      if (error.message.includes("Foreign key constraint")) {
        return NextResponse.json(
          {
            message: "Invalid package ID or team member reference",
            error: error.message,
          },
          { status: 400 }
        );
      }
    }

    return NextResponse.json(
      {
        message: "Failed to create template",
        error:
          process.env.NODE_ENV === "development"
            ? (error as any)?.message
            : undefined,
      },
      { status: 500 }
    );
  }
}
