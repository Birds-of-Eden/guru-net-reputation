/// app/api/zisanpackages/[id]/templates/route.ts

import prisma from "@/lib/prisma";
import { activeTemplateAssets, tasksWithoutRemovedAssets } from "@/lib/template-site-assets";
import { NextResponse } from "next/server";
import { isTemplateStatus } from "@/lib/template-status";
import { templatePostingTasksWhere } from "@/lib/template-edit-lock";
import { getPendingTemplateId, unusedOnboardingTemplateWhere } from "@/lib/onboarding-template";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: packageId } = await params;
    const { searchParams } = new URL(req.url);
    const status = searchParams.get("status");
    const forOnboarding = searchParams.get("onboarding") === "true";

    if (forOnboarding) {
      const drafts = await prisma.client.findMany({
        where: { packageId, status: "draft" },
        select: { client_field_06: true },
      });
      const pendingIds = drafts.flatMap(({ client_field_06 }) => {
        const id = getPendingTemplateId(client_field_06);
        return id ? [id] : [];
      });
      const templates = await prisma.template.findMany({
        where: {
          ...unusedOnboardingTemplateWhere,
          packageId,
          ...(status && isTemplateStatus(status) ? { status } : {}),
          id: { notIn: pendingIds },
        },
        include: {
          sitesAssets: activeTemplateAssets,
          templateTeamMembers: { include: { agent: true } },
          _count: { select: { sitesAssets: activeTemplateAssets, templateTeamMembers: true } },
        },
        orderBy: { name: "asc" },
      });
      return NextResponse.json(templates, { headers: { "Cache-Control": "private, no-store" } });
    }

    // 1) Load templates with _count and sitesAssets (with their own _count)
    const templates = await prisma.template.findMany({
      where: {
        packageId,
        ...(status && isTemplateStatus(status) ? { status } : {}),
      },
      include: {
        package: true,
        templateTeamMembers: { include: { agent: true } },
        sitesAssets: {
          ...activeTemplateAssets,
          include: {
            _count: {
              select: {
                tasks: true,
                assignmentSettings: true,
              },
            },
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

    const pendingDraftClients = await prisma.client.findMany({
      where: {
        packageId,
        status: "draft",
      },
      select: {
        id: true,
        client_field_06: true,
      },
    });

    const pendingDraftByTemplateId = new Map<string, number>();
    for (const client of pendingDraftClients) {
      const pendingTemplateId = getPendingTemplateId(client.client_field_06);
      if (!pendingTemplateId) continue;
      pendingDraftByTemplateId.set(
        pendingTemplateId,
        (pendingDraftByTemplateId.get(pendingTemplateId) ?? 0) + 1
      );
    }

    // 2) Enrich each template (clients, tasksCount, plus a small breakdown for site assets)
    const enriched = await Promise.all(
      templates.map(async (t) => {
        // DISTINCT clients attached via assignments
        const groups = await prisma.assignment.groupBy({
          by: ["clientId"],
          where: { templateId: t.id, clientId: { not: null } },
        });

        const clientIds = groups
          .map((g) => g.clientId)
          .filter((cid): cid is string => Boolean(cid));

        const clients =
          clientIds.length > 0
            ? await prisma.client.findMany({
                where: { id: { in: clientIds } },
                select: {
                  id: true,
                  name: true,
                  company: true,
                  avatar: true,
                  status: true,
                },
              })
            : [];

        const [tasksCount, postingTask] = await Promise.all([
          prisma.task.count({ where: { assignment: { templateId: t.id }, ...tasksWithoutRemovedAssets } }),
          prisma.task.findFirst({
            where: templatePostingTasksWhere(t.id),
            select: { id: true },
          }),
        ]);

        // Optional: compact breakdown of site assets by type from what's already included
        const siteAssetsByType = t.sitesAssets.reduce<Record<string, number>>(
          (acc, a) => {
            acc[a.type] = (acc[a.type] ?? 0) + 1;
            return acc;
          },
          {}
        );

        return {
          ...t,
          // keep the full list of TemplateSiteAsset rows (each with its _count)
          sitesAssets: t.sitesAssets,
          // quick totals for convenience
          siteAssetsCount: t._count.sitesAssets,
          siteAssetsByType,
          // assignment-related enrichments
          assignedClients: clients,
          assignedClientsCount: clients.length,
          tasksCount,
          editLocked: postingTask !== null,
          pendingDraftClientsCount: pendingDraftByTemplateId.get(t.id) ?? 0,
          hasPendingDraftPublish:
            (pendingDraftByTemplateId.get(t.id) ?? 0) > 0,
        };
      })
    );

    return NextResponse.json(enriched);
  } catch (error) {
    console.error("Failed to fetch templates for this package:", error);
    return NextResponse.json(
      { error: "Failed to fetch templates for this package" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // Normalize the package id (handles URLs like /id-abc123)
    const { id } = await params;
    const packageId = id.replace(/^id-/, "");

    const { templateId } = await req.json().catch(() => ({} as any));
    if (!templateId || typeof templateId !== "string") {
      return NextResponse.json(
        { error: "templateId is required in request body" },
        { status: 400 }
      );
    }

    // Verify the template really belongs to this package
    const owned = await prisma.template.findFirst({
      where: { id: templateId, packageId },
      select: { id: true, name: true },
    });
    if (!owned) {
      return NextResponse.json(
        { error: "Template does not belong to this package" },
        { status: 403 }
      );
    }

    // Cascade delete – database will remove everything linked to this template
    await prisma.template.delete({ where: { id: templateId } });

    return NextResponse.json({
      success: true,
      deletedTemplateId: templateId,
      message: `Template "${owned.name ?? owned.id}" deleted successfully.`,
    });
  } catch (err) {
    console.error("Template delete error:", err);
    return NextResponse.json(
      { error: "Failed to delete template" },
      { status: 500 }
    );
  }
}
