// app/api/templates/[id]/route.ts

import { type NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { postingCycleFromInput } from "@/lib/posting-cycle";
import { diffChanges } from "@/utils/audit"; // না থাকলে নিচের লোকাল fallback ব্যবহার করো
import { normalizeAssetTypeSlug } from "@/lib/asset-types";
import { fetchAssetTypeMap } from "@/lib/asset-types.server";
import { getAuthUser } from "@/lib/getAuthUser";
import { normalizeTemplateStatus } from "@/lib/template-status";
import { templatePostingTasksWhere, TEMPLATE_POSTING_LOCK_MESSAGE } from "@/lib/template-edit-lock";
import { activeTemplateAssets, TEMPLATE_ASSET_REMOVED_FIELD } from "@/lib/template-site-assets";
import { historicalAssetTaskStatuses, templateAssetTaskName } from "@/lib/template-asset-task-name";

class TemplateEditConflict extends Error {}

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

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: templateId } = await params;
    const currentUser = await getAuthUser();
    if (!currentUser?.id) {
      return NextResponse.json({ message: "Sign in to edit templates." }, { status: 401 });
    }
    if (!currentUser.permissions?.includes("template_edit")) {
      return NextResponse.json(
        { message: "You do not have permission to edit templates." },
        { status: 403 }
      );
    }

    const body = await request.json();
    const currentUserRole =
      typeof currentUser?.role === "string"
        ? currentUser.role
        : currentUser?.role?.name;
    const {
      name,
      description,
      status = "draft",
      packageId,
      sitesAssets,
      originalSiteAssetIds,
      teamMembers,
    } = body;

    const normalizedStatus = normalizeTemplateStatus(status);

    if (
      typeof name !== "string" || !name.trim() ||
      (packageId != null && (typeof packageId !== "string" || !packageId.trim())) ||
      (sitesAssets !== undefined && !Array.isArray(sitesAssets)) ||
      (originalSiteAssetIds !== undefined && !Array.isArray(originalSiteAssetIds)) ||
      (teamMembers !== undefined && !Array.isArray(teamMembers))
    ) {
      return NextResponse.json(
        { message: "A template name and valid template fields are required" },
        { status: 400 }
      );
    }

    const assetTypeMap = sitesAssets?.length
      ? await fetchAssetTypeMap({ includeInactive: true })
      : new Map();
    if (sitesAssets?.length && !assetTypeMap.size) {
      return NextResponse.json(
        { message: "No asset types configured. Seed AssetType first." },
        { status: 500 }
      );
    }

    const fallbackType =
      assetTypeMap.has("other_asset")
        ? "other_asset"
        : assetTypeMap.keys().next().value;

    const normalizedAssets = (sitesAssets ?? [])
      .filter((asset: any) => asset?.id != null || (typeof asset?.name === "string" && asset.name.trim()))
      .map((asset: any) => {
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

    const normalizePostingDuration = (val: any) => {
      if (val === null || val === undefined || String(val).trim() === "") return null;
      const n = Number.parseInt(String(val), 10);
      if (!Number.isFinite(n) || Number.isNaN(n) || n <= 0) return null;
      return n;
    };

    const validSitesAssets = normalizedAssets.map(({ asset, normalizedType }) => ({
      id: asset.id,
      data: {
        type: normalizedType,
        name: typeof asset.name === "string" ? asset.name.trim() : "",
        url: asset.url?.trim() || null,
        description: asset.description?.trim() || null,
        isRequired: Boolean(asset.isRequired),
        defaultPostingFrequency:
          asset.id != null && asset.defaultPostingFrequency === null
            ? null
            : Math.max(0, Number.parseInt(String(asset.defaultPostingFrequency), 10) || 0),
        ...postingCycleFromInput(asset),
        defaultIdealDurationMinutes:
          asset.id != null && asset.defaultIdealDurationMinutes === null
            ? null
            : Math.max(1, Number.parseInt(String(asset.defaultIdealDurationMinutes), 10) || 30),
        defaultIdealDurationMinutesForPosting: normalizePostingDuration(
          asset.defaultIdealDurationMinutesForPosting
        ),
      },
    }));

    const validTeamMembers = teamMembers
      ?.filter((member: any) => member.agentId && member.role)
      .map((member: any) => ({
        agentId: member.agentId,
        role: member.role.trim(),
        teamId:
          member.teamId && member.teamId !== "none" ? member.teamId : null,
      }));

    const updated = await prisma.$transaction(async (tx) => {
      // Serialize edits and let in-flight foreign-key inserts finish before
      // checking for posting tasks and assets that are safe to remove.
      await tx.$queryRaw`SELECT id FROM "Template" WHERE id = ${templateId} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "Assignment" WHERE "templateId" = ${templateId} ORDER BY id FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "TemplateSiteAsset" WHERE "templateId" = ${templateId} ORDER BY id FOR UPDATE`;

      const existing = await tx.template.findUnique({
        where: { id: templateId },
        include: {
          sitesAssets: {
            ...activeTemplateAssets,
            select: { id: true, name: true },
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
      if (!existing) {
        throw new Error("NOT_FOUND");
      }

      if (
        (currentUserRole === "am" || currentUserRole === "am_ceo") &&
        (normalizedStatus === "approved" || normalizedStatus === "rejected") &&
        normalizedStatus !== normalizeTemplateStatus(existing.status)
      ) {
        return null;
      }

      const postingTask = await tx.task.findFirst({
        where: templatePostingTasksWhere(templateId),
        select: { id: true },
      });
      if (postingTask) throw new TemplateEditConflict(TEMPLATE_POSTING_LOCK_MESSAGE);

      const existingAssetsById = new Map(existing.sitesAssets.map((asset) => [asset.id, asset]));
      const originalIds = originalSiteAssetIds && new Set<number>(originalSiteAssetIds);
      const staleAssetsMessage = "The site asset list has changed. Refresh the template and try again.";
      if (
        originalIds &&
        (originalIds.size !== existingAssetsById.size ||
          existing.sitesAssets.some(({ id }) => !originalIds.has(id)))
      ) {
        throw new TemplateEditConflict(staleAssetsMessage);
      }
      const retainedIds = new Set<number>();
      for (const { id, data } of validSitesAssets) {
        if (!data.name) {
          throw new TemplateEditConflict("Every existing site asset must have a name.");
        }
        if (id == null) continue;
        if (!existingAssetsById.has(id) || retainedIds.has(id)) {
          throw new TemplateEditConflict(staleAssetsMessage);
        }
        retainedIds.add(id);
      }

      const removedAssets = sitesAssets === undefined ? [] : existing.sitesAssets.filter(
        ({ id }) => !retainedIds.has(id)
      );
      const updatedTemplate = await tx.template.update({
        where: { id: templateId },
        data: {
          name: name.trim(),
          description: description?.trim() || null,
          status: normalizedStatus,
          packageId: packageId ?? existing.packageId,
          sitesAssets: sitesAssets === undefined ? undefined : {
            updateMany: removedAssets.length
              ? {
                  where: { id: { in: removedAssets.map(({ id }) => id) } },
                  data: { [TEMPLATE_ASSET_REMOVED_FIELD]: true },
                }
              : undefined,
            update: validSitesAssets.flatMap(({ id, data }) =>
              id == null ? [] : [{ where: { id }, data }]
            ),
            create: validSitesAssets.flatMap(({ id, data }) => id == null ? [data] : []),
          },
          templateTeamMembers: validTeamMembers === undefined ? undefined : {
            deleteMany: { agentId: { notIn: validTeamMembers.map(({ agentId }) => agentId) } },
            upsert: validTeamMembers.map(({ agentId, role, teamId }) => ({
              where: { templateId_agentId: { templateId, agentId } },
              update: { role, teamId },
              create: { agentId, role, teamId, assignedDate: new Date() },
            })),
          },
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

      for (const { id, data } of validSitesAssets) {
        const previousAsset = existingAssetsById.get(id);
        if (!previousAsset || previousAsset.name === data.name) continue;
        await tx.task.updateMany({
          where: {
            templateSiteAssetId: previousAsset.id,
            assignmentId: { not: null },
            name: templateAssetTaskName(previousAsset.name),
            status: { notIn: historicalAssetTaskStatuses },
            OR: [{ taskType: "regularjob" }, { taskType: null }],
          },
          data: { name: templateAssetTaskName(data.name) },
        });
      }

      const changes = diffChanges(
        sanitizeTemplate(existing),
        sanitizeTemplate(updatedTemplate),
        ["updatedAt", "createdAt"]
      );

      await tx.activityLog.create({
        data: {
          id: crypto.randomUUID(),
          entityType: "Template",
          entityId: updatedTemplate.id,
          userId: currentUser.id,
          action: "update",
          details: { changes, removedAssetIds: removedAssets.map(({ id }) => id) },
        },
      });

      return updatedTemplate;
    }, { timeout: 15_000 });

    if (!updated) {
      return NextResponse.json(
        { message: "AM users cannot mark templates as approved or rejected." },
        { status: 403 }
      );
    }

    return NextResponse.json(updated, { status: 200 });
  } catch (error: any) {
    if (error instanceof TemplateEditConflict) {
      return NextResponse.json({ message: error.message }, { status: 409 });
    }
    if (error?.message === "NOT_FOUND") {
      return NextResponse.json(
        { message: "Template not found" },
        { status: 404 }
      );
    }

    console.error("Error updating template:", error);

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
        message: "Failed to update template",
        error:
          process.env.NODE_ENV === "development"
            ? (error as any)?.message
            : undefined,
      },
      { status: 500 }
    );
  }
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: templateId } = await params;

    if (!templateId) {
      return NextResponse.json(
        { message: "Template ID is required" },
        { status: 400 }
      );
    }

    const template = await prisma.template.findUnique({
      where: { id: templateId },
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
    });

    if (!template) {
      return NextResponse.json(
        { message: "Template not found" },
        { status: 404 }
      );
    }

    const postingTask = await prisma.task.findFirst({
      where: templatePostingTasksWhere(templateId),
      select: { id: true },
    });
    return NextResponse.json({ ...template, editLocked: postingTask !== null });
  } catch (error) {
    console.error("Error fetching template:", error);
    return NextResponse.json(
      {
        message: "Failed to fetch template",
        error:
          process.env.NODE_ENV === "development"
            ? (error as any)?.message
            : undefined,
      },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: templateId } = await params;

  try {
    const actorId =
      (request.headers.get("x-actor-id") as string) ||
      (request.nextUrl.searchParams.get("actorId") as string) ||
      null;

    await prisma.$transaction(async (tx) => {
      // 1) Verify exists
      const existing = await tx.template.findUnique({
        where: { id: templateId },
        select: { id: true, name: true, packageId: true },
      });
      if (!existing) throw new Error("NOT_FOUND");

      // 2) Pre-compute child counts for audit (purely informational)
      const [
        siteAssetsCount,
        teamMembersCount,
        assignmentsCount,
        tasksCount,
        settingsCount,
        commentsCount,
        reportsCount,
        notificationsCount,
      ] = await Promise.all([
        tx.templateSiteAsset.count({ where: { templateId } }),
        tx.templateTeamMember.count({ where: { templateId } }),
        tx.assignment.count({ where: { templateId } }),
        tx.task.count({
          where: {
            OR: [
              { assignment: { templateId } }, // tasks created via assignments
              { templateSiteAsset: { templateId } }, // tasks created via assets
            ],
          },
        }),
        tx.assignmentSiteAssetSetting.count({
          where: {
            OR: [
              { assignment: { templateId } },
              { templateSiteAsset: { templateId } },
            ],
          },
        }),
        tx.comment.count({
          where: {
            task: {
              OR: [
                { assignment: { templateId } },
                { templateSiteAsset: { templateId } },
              ],
            },
          },
        }),
        tx.report.count({
          where: {
            task: {
              OR: [
                { assignment: { templateId } },
                { templateSiteAsset: { templateId } },
              ],
            },
          },
        }),
        tx.notification.count({
          where: {
            task: {
              OR: [
                { assignment: { templateId } },
                { templateSiteAsset: { templateId } },
              ],
            },
          },
        }),
      ]);

      // 3) Single call — DB cascades will delete EVERYTHING downstream
      await tx.template.delete({ where: { id: templateId } });

      // 4) Audit log
      await tx.activityLog.create({
        data: {
          id: crypto.randomUUID(),
          entityType: "Template",
          entityId: existing.id,
          userId: actorId,
          action: "delete",
          details: {
            name: existing.name,
            packageId: existing.packageId ?? null,
            // purely informational snapshot of what got removed
            deletedCounts: {
              siteAssets: siteAssetsCount,
              teamMembers: teamMembersCount,
              assignments: assignmentsCount,
              tasks: tasksCount,
              assignmentSiteAssetSettings: settingsCount,
              comments: commentsCount,
              reports: reportsCount,
              notifications: notificationsCount,
            },
          },
        },
      });
    });

    return NextResponse.json({ message: "Template deleted successfully" });
  } catch (error: any) {
    if (error?.message === "NOT_FOUND") {
      return NextResponse.json(
        { message: "Template not found" },
        { status: 404 }
      );
    }

    console.error("Error deleting template:", error);
    return NextResponse.json(
      {
        message: "Failed to delete template",
        // no env branching; same behavior for dev/prod
      },
      { status: 500 }
    );
  }
}
