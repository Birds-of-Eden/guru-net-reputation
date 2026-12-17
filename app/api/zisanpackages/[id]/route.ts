// app/api/zisanpackages/[id]/route.ts

import { NextRequest, NextResponse } from "next/server";
import { PackageType } from "@prisma/client";
import { z } from "zod";
import { getAuthUser } from "@/lib/getAuthUser";
import prisma from "@/lib/prisma";
import { logActivity } from "@/lib/logActivity";
import { diffChanges, sanitizePackage } from "@/utils/audit";

// ✅ GET Package by ID (no audit)
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;

  try {
    const pkg = await prisma.package.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        description: true,
        totalMonths: true,
        type: true,
        _count: {
          select: {
            clients: true,
            templates: true,
          },
        },
      },
    });

    if (!pkg) {
      return NextResponse.json({ error: "Package not found" }, { status: 404 });
    }

    return NextResponse.json(pkg);
  } catch (error) {
    return NextResponse.json(
      { error: "Failed to fetch package" },
      { status: 500 }
    );
  }
}

// Omitted fields keep their old values. Explicit null clears optional fields.
const dataEntryUpdate = z.object({
  name: z.string().trim().min(2, "Package name must be at least 2 characters").optional(),
  description: z.string().trim().nullable().optional(),
  type: z.enum(PackageType, { error: "Invalid package type" }).optional(),
  totalMonths: z.number().int("Duration must be a whole number of months")
    .min(1, "Months must be between 1 and 120")
    .max(120, "Months must be between 1 and 120").nullable().optional(),
}).refine((data) => Object.keys(data).length > 0, "Provide at least one package field");

// ✅ PUT - Update Package (with audit log)
export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;

  let isDataEntry = false;
  try {
    const user = await getAuthUser();
    if (!user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    isDataEntry = user.role === "data_entry";
    if (isDataEntry && !user.permissions?.includes("package_edit")) {
      return NextResponse.json({ error: "You do not have permission to edit packages." }, { status: 403 });
    }

    let body = await req.json();
    if (isDataEntry) {
      const parsed = dataEntryUpdate.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 });
      }
      body = parsed.data;
    }
    const { name, description, type, totalMonths } = body;
    const actorId = isDataEntry ? user.id :
      (typeof body.actorId === "string" && body.actorId) ||
      (typeof (req.headers.get("x-actor-id") || "") === "string" &&
        (req.headers.get("x-actor-id") as string)) ||
      null;

    const updated = await prisma.$transaction(async (tx) => {
      const existing = await tx.package.findUnique({ where: { id } });
      if (!existing) {
        throw new Error("NOT_FOUND");
      }

      const pkg = await tx.package.update({
        where: { id },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(description !== undefined
            ? { description: description || null }
            : {}),
          ...(type !== undefined ? { type } : {}),
          ...(totalMonths !== undefined ? { totalMonths } : {}),
        },
      });

      // diff only changed fields
      const changes = diffChanges(
        sanitizePackage(existing),
        sanitizePackage(pkg),
        ["updatedAt", "createdAt"]
      );

      await tx.activityLog.create({
        data: {
          id: crypto.randomUUID(),
          entityType: "Package",
          entityId: pkg.id,
          userId: actorId,
          action: "update",
          details: { changes },
        },
      });

      return pkg;
    });

    return NextResponse.json(updated);
  } catch (error: any) {
    if (isDataEntry && error instanceof SyntaxError) {
      return NextResponse.json({ error: "Invalid package update JSON." }, { status: 400 });
    }
    if (isDataEntry && error?.code === "P2002" && error.meta?.target?.includes("name")) {
      return NextResponse.json(
        { error: "A package with this name already exists. Choose a different name." },
        { status: 409 }
      );
    }
    if (error?.message === "NOT_FOUND") {
      return NextResponse.json({ error: "Package not found" }, { status: 404 });
    }
    console.error("Update failed", error);
    return NextResponse.json(
      { error: isDataEntry ? "Could not save the package. Please try again." : "Update failed" },
      { status: 500 }
    );
  }
}

// ✅ DELETE - Delete Package (with audit log) -- Faysal Created this on 25/09/25
export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id: packageId } = await context.params;

  try {
    const actorId =
      (req.nextUrl.searchParams.get("actorId") as string | null) ??
      (req.headers.get("x-actor-id") as string | null) ??
      null;

    console.log(
      `[Package Delete Cascade] START packageId=${packageId}, actorId=${
        actorId || "null"
      }`
    );

    await prisma.$transaction(async (tx) => {
      // Ensure package exists first (so we can log a nice 404 outside)
      const existing = await tx.package.findUnique({
        where: { id: packageId },
        select: { id: true, name: true, description: true },
      });
      if (!existing) {
        throw new Error("NOT_FOUND");
      }

      // --- Your raw SQL cascade sequence (parameterized) ---
      // 1) Comments of tasks in this package
      await tx.$executeRaw`
        DELETE FROM "Comment"
        WHERE "taskId" IN (
          SELECT t."id"
          FROM "Task" t
          JOIN "Assignment" a ON a."id" = t."assignmentId"
          JOIN "Template" tp ON tp."id" = a."templateId"
          WHERE tp."packageId" = ${packageId}
        );
      `;

      // 2) Reports of tasks in this package
      await tx.$executeRaw`
        DELETE FROM "Report"
        WHERE "taskId" IN (
          SELECT t."id"
          FROM "Task" t
          JOIN "Assignment" a ON a."id" = t."assignmentId"
          JOIN "Template" tp ON tp."id" = a."templateId"
          WHERE tp."packageId" = ${packageId}
        );
      `;

      // 3) Notifications of tasks in this package
      await tx.$executeRaw`
        DELETE FROM "Notification"
        WHERE "taskId" IN (
          SELECT t."id"
          FROM "Task" t
          JOIN "Assignment" a ON a."id" = t."assignmentId"
          JOIN "Template" tp ON tp."id" = a."templateId"
          WHERE tp."packageId" = ${packageId}
        );
      `;

      // 4) NULL-out assigned agents first (preserve users)
      await tx.$executeRaw`
        UPDATE "Task"
        SET "assignedToId" = NULL
        WHERE "assignmentId" IN (
          SELECT a."id"
          FROM "Assignment" a
          JOIN "Template" tp ON tp."id" = a."templateId"
          WHERE tp."packageId" = ${packageId}
        );
      `;

      // 5) Delete tasks
      await tx.$executeRaw`
        DELETE FROM "Task"
        WHERE "assignmentId" IN (
          SELECT a."id"
          FROM "Assignment" a
          JOIN "Template" tp ON tp."id" = a."templateId"
          WHERE tp."packageId" = ${packageId}
        );
      `;

      // 6) Delete assignment site-asset settings
      await tx.$executeRaw`
        DELETE FROM "AssignmentSiteAssetSetting"
        WHERE "assignmentId" IN (
          SELECT a."id"
          FROM "Assignment" a
          JOIN "Template" tp ON tp."id" = a."templateId"
          WHERE tp."packageId" = ${packageId}
        );
      `;

      // 7) Delete assignments
      await tx.$executeRaw`
        DELETE FROM "Assignment"
        WHERE "templateId" IN (
          SELECT "id" FROM "Template" WHERE "packageId" = ${packageId}
        );
      `;

      // 8) Remove template-team memberships
      await tx.$executeRaw`
        DELETE FROM "TemplateTeamMember"
        WHERE "templateId" IN (
          SELECT "id" FROM "Template" WHERE "packageId" = ${packageId}
        );
      `;

      // 9) Delete template site assets
      await tx.$executeRaw`
        DELETE FROM "TemplateSiteAsset"
        WHERE "templateId" IN (
          SELECT "id" FROM "Template" WHERE "packageId" = ${packageId}
        );
      `;

      // 10) Delete templates
      await tx.$executeRaw`
        DELETE FROM "Template"
        WHERE "packageId" = ${packageId};
      `;

      // 11) Finally delete the package
      await tx.$executeRaw`
        DELETE FROM "Package"
        WHERE "id" = ${packageId};
      `;

      // Activity log (best-effort)
      try {
        await tx.activityLog.create({
          data: {
            id: crypto.randomUUID(),
            entityType: "Package",
            entityId: existing.id,
            userId: actorId,
            action: "delete",
            details: {
              name: existing.name ?? null,
              description: existing.description ?? null,
              cascade: true,
            },
          },
        });
      } catch {
        // ignore if no activityLog table
      }
    });

    console.log(`[Package Delete Cascade] DONE packageId=${packageId}`);

    return NextResponse.json({
      message: "Package deleted successfully (cascade).",
    });
  } catch (error: any) {
    if (error?.message === "NOT_FOUND") {
      return NextResponse.json(
        { error: "Package not found." },
        { status: 404 }
      );
    }
    console.error("[Package Delete Cascade] ERROR:", error);
    return NextResponse.json(
      { error: "Failed to delete package (cascade)." },
      { status: 500 }
    );
  }
}
