// app/api/assignments/[id]/customize-template/route.ts
import { ClientUnavailable, lockClientForWork } from "@/lib/client-status";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { activeTemplateAssets, tasksWithoutRemovedAssets, settingsWithoutRemovedAssets } from "@/lib/template-site-assets";
import {
  copyPostingCycleFields,
  postingCycleFromInput,
  SETTING_INTERVAL_FIELD,
  SETTING_OFFSET_FIELD,
} from "@/lib/posting-cycle";
import { assignmentAssetHistory, moveAssignmentTasks } from "@/lib/assignment-asset-history";
import { TaskStatus, TaskPriority, PeriodType } from "@prisma/client";
import { randomUUID } from "crypto";
import { getDefaultCategoryBySlug, normalizeAssetTypeSlug } from "@/lib/asset-types";
import { resolveCategoryName } from "@/lib/asset-types.server";
import {
  authenticateUser,
  canModifyAssignment,
  getAuthErrorResponse,
} from "@/lib/auth-middleware";

/**
 * ONE-STEP SOLUTION: Clone template and sync assignment
 * 
 * This endpoint:
 * 1. Clones the current template (or specified template) for this specific client
 * 2. Updates the assignment to use the new custom template
 * 3. Allows adding new site assets to the custom template
 * 4. Generates tasks only for the NEW assets
 * 5. Does NOT affect existing tasks or other clients
 * 
 * POST /api/assignments/{assignmentId}/customize-template
 * Body: {
 *   newAssets?: Array<{ // New site assets to add
 *     type: string,
 *     name: string,
 *     customName?: string, // Optional custom name that overrides default name
 *     url?: string,
 *     description?: string,
 *     isRequired: boolean,
 *     defaultPostingFrequency?: number,
 *     defaultIdealDurationMinutes?: number
 *     defaultIdealDurationMinutesForPosting?: number
 *   }>,
 *   replacements?: Array<{ // Replace existing assets
 *     oldAssetId: number, // ID from current template
 *     newAssetName: string,
 *     newAssetType?: string,
 *     newAssetUrl?: string,
 *     newAssetDescription?: string,
 *     isRequired?: boolean,
 *     defaultPostingFrequency?: number,
 *     defaultIdealDurationMinutes?: number
 *     defaultIdealDurationMinutesForPosting?: number
 *   }>,
 *   customTemplateName?: string // Optional custom name for the new template
 *   idempotencyKey?: string // Optional key to prevent duplicate operations
 *   forceRecreate?: boolean // Force recreate even if idempotency key exists (default: false)
 * }
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: assignmentId } = await params;

  try {
    // 🔒 AUTH CHECK: Authenticate and authorize user
    const authContext = await authenticateUser(request);
    
    if (!(await canModifyAssignment(authContext.userId, assignmentId))) {
      return NextResponse.json(
        { message: "You do not have permission to modify this assignment" },
        { status: 403 }
      );
    }

    const body = await request.json();
    const {
      newAssets = [],
      replacements = [],
      customTemplateName,
      idempotencyKey,
      forceRecreate = false,
    } = body as {
      newAssets?: Array<{
        type: string;
        name: string;
        customName?: string;  // Optional custom name
        url?: string;
        description?: string;
        isRequired: boolean;
        defaultPostingFrequency?: number;
        postingInterval?: number;
        postingStartOffset?: number;
        defaultIdealDurationMinutes?: number;
        defaultIdealDurationMinutesForPosting?: number;
      }>;
      replacements?: Array<{
        oldAssetId: number;
        newAssetName: string;
        newAssetType?: string;
        newAssetUrl?: string;
        newAssetDescription?: string;
        isRequired?: boolean;
        defaultPostingFrequency?: number;
        postingInterval?: number;
        postingStartOffset?: number;
        defaultIdealDurationMinutes?: number;
        defaultIdealDurationMinutesForPosting?: number;
      }>;
      customTemplateName?: string;
      idempotencyKey?: string;
      forceRecreate?: boolean;
    };

    const actorId =
      (request.headers.get("x-actor-id") as string) ||
      (request.nextUrl.searchParams.get("actorId") as string) ||
      null;

    const CATEGORY_NAME_BY_TYPE = getDefaultCategoryBySlug();

    const result = await prisma.$transaction(async (tx) => {
      // 1) Load current assignment
      const assignment = await tx.assignment.findUnique({
        where: { id: assignmentId },
        include: {
          client: true,
          template: {
            include: {
              sitesAssets: activeTemplateAssets,
              templateTeamMembers: true,
            },
          },
          tasks: {
            where: {
              ...tasksWithoutRemovedAssets,
              status: {
                notIn: [TaskStatus.cancelled],
              },
            },
            include: {
              templateSiteAsset: true,
            },
          },
          siteAssetSettings: settingsWithoutRemovedAssets,
        },
      });

      if (!assignment) {
        throw new Error("ASSIGNMENT_NOT_FOUND");
      }
      if (assignment.clientId) await lockClientForWork(tx, assignment.clientId);

      if (!assignment.template) {
        throw new Error("NO_TEMPLATE_ATTACHED");
      }

      const sourceTemplate = assignment.template;
      const client = assignment.client;

      if (!client) {
        throw new Error("CLIENT_NOT_FOUND");
      }

      // 1.5) 🔥 IDEMPOTENCY CHECK: Prevent duplicate customizations
      if (idempotencyKey && !forceRecreate) {
        // Check if this operation was already performed
        const existingLog = await tx.activityLog.findFirst({
          where: {
            entityType: "Assignment",
            entityId: assignmentId,
            action: "customize_template",
            details: {
              path: ["idempotencyKey"],
              equals: idempotencyKey,
            },
          },
          orderBy: { timestamp: "desc" },
        });

        if (existingLog) {
          // Operation already completed, return existing result
          const existingAssignment = await tx.assignment.findUnique({
            where: { id: assignmentId },
            include: {
              client: true,
              template: {
                include: {
                  sitesAssets: activeTemplateAssets,
                  templateTeamMembers: {
                    include: {
                      agent: {
                        select: {
                          id: true,
                          name: true,
                          email: true,
                          image: true,
                        },
                      },
                    },
                  },
                },
              },
              tasks: {
                where: tasksWithoutRemovedAssets,
                include: {
                  assignedTo: true,
                  category: true,
                  templateSiteAsset: true,
                },
                orderBy: { createdAt: "desc" },
              },
              siteAssetSettings: {
                ...settingsWithoutRemovedAssets,
                include: {
                  templateSiteAsset: true,
                },
              },
            },
          });

          return {
            assignment: existingAssignment,
            skipped: true,
            reason: "Operation already completed (idempotency)",
            previousOperation: existingLog.timestamp,
          };
        }
      }

      // 2) Generate unique custom template name
      const baseName =
        customTemplateName ||
        `${sourceTemplate.name || "Template"} (Custom for ${client.name})`;
      let uniqueName = baseName;
      let counter = 1;

      while (
        await tx.template.findFirst({
          where: { name: uniqueName },
          select: { id: true },
        })
      ) {
        uniqueName = `${baseName} (${counter++})`;
      }

      // 3) Create custom template (clone)
      const customTemplate = await tx.template.create({
        data: {
          name: uniqueName,
          description: `Custom template for client: ${client.name}. Modified from: ${sourceTemplate.name}`,
          packageId: sourceTemplate.packageId || client.packageId || null,
          status: "active",
        },
      });

      // 4) Clone all existing SiteAssets from source template
      const clonedAssetMap = new Map<number, number>(); // oldId -> newId

      if (sourceTemplate.sitesAssets.length > 0) {
        for (const asset of sourceTemplate.sitesAssets) {
          const newAsset = await tx.templateSiteAsset.create({
            data: {
              templateId: customTemplate.id,
              type: asset.type,
              name: asset.name,
              url: asset.url || null,
              description: asset.description || null,
              isRequired: asset.isRequired,
              defaultPostingFrequency: asset.defaultPostingFrequency ?? null,
              ...copyPostingCycleFields(asset),
              defaultIdealDurationMinutes:
                asset.defaultIdealDurationMinutes ?? null,
              defaultIdealDurationMinutesForPosting:
                asset.defaultIdealDurationMinutesForPosting ?? null,
            },
          });
          clonedAssetMap.set(asset.id, newAsset.id);
        }
      }

      // 5) Clone Template Team Members
      if (sourceTemplate.templateTeamMembers.length > 0) {
        await tx.templateTeamMember.createMany({
          data: sourceTemplate.templateTeamMembers.map((member) => ({
            templateId: customTemplate.id,
            agentId: member.agentId,
            role: member.role || null,
            teamId: member.teamId || null,
            assignedDate: member.assignedDate || null,
          })),
          skipDuplicates: true,
        });
      }

      // 🔥 5.5) CRITICAL: Migrate ALL AssignmentSiteAssetSettings from old → new asset IDs
      // This preserves client-specific frequency/duration overrides for ALL assets (not just replacements)
      const settingsMigrated: any[] = [];
      
      if (assignment.siteAssetSettings.length > 0) {
        for (const oldSetting of assignment.siteAssetSettings) {
          const oldAssetId = oldSetting.templateSiteAssetId;
          const newAssetId = clonedAssetMap.get(oldAssetId);

          if (newAssetId) {
            // Create new setting with same values but new asset ID
            await tx.assignmentSiteAssetSetting.create({
              data: {
                assignmentId: assignment.id,
                templateSiteAssetId: newAssetId, // ← NEW cloned asset ID
                requiredFrequency: oldSetting.requiredFrequency,
                period: oldSetting.period,
                idealDurationMinutes: oldSetting.idealDurationMinutes,
                // Keep the per-client posting cycle override
                [SETTING_INTERVAL_FIELD]: oldSetting[SETTING_INTERVAL_FIELD] ?? null,
                [SETTING_OFFSET_FIELD]: oldSetting[SETTING_OFFSET_FIELD] ?? null,
              },
            });

            settingsMigrated.push({
              oldAssetId,
              newAssetId,
              requiredFrequency: oldSetting.requiredFrequency,
              period: oldSetting.period,
            });
          }
        }
      }

      const assetTypes = await tx.assetType.findMany({
        select: { slug: true, categoryName: true, isActive: true },
      });
      const assetTypeMap = new Map(
        assetTypes.map((t) => [
          t.slug,
          {
            id: t.slug,
            slug: t.slug,
            label: t.slug,
            isActive: t.isActive,
            sortOrder: 0,
            categoryName: t.categoryName ?? null,
          },
        ])
      );

      // 6) Ensure task categories exist
      const categoryNames = new Set<string>(Object.values(CATEGORY_NAME_BY_TYPE));
      for (const t of assetTypes) {
        if (t.categoryName) categoryNames.add(t.categoryName);
      }
      await Promise.all(
        Array.from(categoryNames).map((name) =>
          tx.taskCategory.upsert({
            where: { name },
            create: { name },
            update: {},
          })
        )
      );

      const categories = await tx.taskCategory.findMany();
      const categoryIdByName = new Map(categories.map((c) => [c.name, c.id]));

      const now = new Date();
      const defaultDueDate = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

      const tasksCreated: any[] = [];
      const tasksArchived: any[] = [];
      const assetsAdded: any[] = [];
      const assetsReplaced: any[] = [];

      const aliases = await assignmentAssetHistory(tx, assignmentId, sourceTemplate.id);

      // 7) Handle REPLACEMENTS
      const seenOldAssetIds = new Set<number>();
      for (const replacement of replacements) {
        const oldAssetId = Number(replacement.oldAssetId);
        if (seenOldAssetIds.has(oldAssetId)) {
          throw new Error("DUPLICATE_REPLACEMENT");
        }
        seenOldAssetIds.add(oldAssetId);
        const newAssetInClonedTemplate = clonedAssetMap.get(oldAssetId);

        if (!newAssetInClonedTemplate) {
          console.warn(`Old asset ${oldAssetId} not found in cloned template`);
          continue;
        }

        // Get the old asset from source to preserve type/settings if not specified
        const oldAsset = sourceTemplate.sitesAssets.find(
          (a) => a.id === oldAssetId
        );

        const rawType = replacement.newAssetType ?? oldAsset?.type;
        const normalizedType = normalizeAssetTypeSlug(String(rawType ?? ""));
        if (replacement.newAssetType && (!normalizedType || !assetTypeMap.has(normalizedType))) {
          throw new Error("INVALID_ASSET_TYPE");
        }

        // A sent field (even "") is authoritative for the new asset; only an
        // omitted field falls back to the old asset's value.
        const textOrOld = (value: string | undefined, old: string | null | undefined) =>
          value !== undefined ? value.trim() || null : old ?? null;
        const cycleProvided =
          replacement.postingInterval !== undefined &&
          replacement.postingInterval !== null;

        // Update the cloned asset with new values
        const updatedAsset = await tx.templateSiteAsset.update({
          where: { id: newAssetInClonedTemplate },
          data: {
            name: replacement.newAssetName.trim(),
            type: normalizedType || oldAsset?.type,
            url: textOrOld(replacement.newAssetUrl, oldAsset?.url),
            description: textOrOld(
              replacement.newAssetDescription,
              oldAsset?.description
            ),
            isRequired:
              replacement.isRequired ?? oldAsset?.isRequired ?? false,
            defaultPostingFrequency:
              replacement.defaultPostingFrequency ??
              oldAsset?.defaultPostingFrequency,
            ...(cycleProvided
              ? postingCycleFromInput(replacement)
              : copyPostingCycleFields(oldAsset)),
            defaultIdealDurationMinutes:
              replacement.defaultIdealDurationMinutes ??
              oldAsset?.defaultIdealDurationMinutes,
            defaultIdealDurationMinutesForPosting:
              replacement.defaultIdealDurationMinutesForPosting ??
              oldAsset?.defaultIdealDurationMinutesForPosting,
          },
        });

        assetsReplaced.push({
          oldAssetId,
          newAssetId: updatedAsset.id,
          oldName: oldAsset?.name,
          newName: updatedAsset.name,
        });

        // Category follows the (possibly changed) asset type
        const replacementCategoryName = resolveCategoryName(
          normalizeAssetTypeSlug(updatedAsset.type),
          assetTypeMap,
          CATEGORY_NAME_BY_TYPE
        );
        const replacementCategoryId =
          categoryIdByName.get(replacementCategoryName) ?? null;
        const typeChanged =
          normalizeAssetTypeSlug(updatedAsset.type) !==
          normalizeAssetTypeSlug(oldAsset?.type ?? "");

        // Reset only setup tasks. Historical postings belong to the old site.
        const existingTasks = assignment.tasks.filter(
          (t) => (aliases.get(t.templateSiteAssetId) ?? t.templateSiteAssetId) === oldAssetId &&
            !t.id.startsWith("task_dep_") && !t.id.startsWith("task_dem_") &&
            !t.notes?.startsWith("[AUTO-GENERATED] Posting ")
        );

        for (const task of existingTasks) {
          await tx.task.update({
            where: { id: task.id },
            data: {
              templateSiteAssetId: updatedAsset.id, // Update to new asset
              ...(typeChanged && replacementCategoryId
                ? { categoryId: replacementCategoryId }
                : {}),
              name: `${updatedAsset.name} Task`,
              status: TaskStatus.pending,
              assignedToId: null,
              reassignNotes: null,
              notes: `${task.notes || ""}\n\n[DIRECT REPLACEMENT] Replaced: ${oldAsset?.name || "old asset"} → ${updatedAsset.name}`,
              idealDurationMinutes: updatedAsset.defaultIdealDurationMinutes ?? task.idealDurationMinutes,
              // Clear completion data since it's a new asset
              completedAt: null,
              completionLink: null,
              taskCompletionJson: null,
            },
          });

          if (task.assignedToId) {
            await tx.clientTeamMember.updateMany({
              where: {
                clientId: client.id,
                agentId: task.assignedToId,
                assignedTasks: { gt: 0 },
              },
              data: { assignedTasks: { decrement: 1 } },
            });
          }

          tasksArchived.push({
            taskId: task.id,
            taskName: task.name,
            oldAssetId,
            newAssetId: updatedAsset.id,
            reason: "direct_replacement",
          });
        }

        // Only create new tasks if there were no existing tasks for this asset
        if (existingTasks.length === 0) {
          const categoryId = replacementCategoryId;

          const newTask = {
            id: randomUUID(),
            name: `${updatedAsset.name} Task`,
            assignmentId: assignment.id,
            clientId: assignment.clientId,
            templateSiteAssetId: updatedAsset.id,
            categoryId,
            dueDate: defaultDueDate,
            status: TaskStatus.pending,
            assignedToId: null,
            priority: TaskPriority.medium,
            idealDurationMinutes: updatedAsset.defaultIdealDurationMinutes ?? 30,
            notes: `[REPLACEMENT] This replaces: ${oldAsset?.name || "old asset"}`,
          };

          await tx.task.create({ data: newTask });
          tasksCreated.push({
            taskId: newTask.id,
            taskName: newTask.name,
            assetId: updatedAsset.id,
            assetName: updatedAsset.name,
            type: "replacement",
          });
        }

        // Update setting for replaced asset (already migrated, just update values)
        // Since we already migrated settings from old → new IDs, we update the NEW asset ID
        await tx.assignmentSiteAssetSetting.updateMany({
          where: {
            assignmentId: assignment.id,
            templateSiteAssetId: updatedAsset.id, // Use NEW asset ID (already migrated)
          },
          data: {
            requiredFrequency: updatedAsset.defaultPostingFrequency ?? null,
            idealDurationMinutes:
              updatedAsset.defaultIdealDurationMinutes ?? null,
            // A cycle chosen for the replacement wins over any old per-client
            // override: clear it so the new asset's own cycle applies.
            ...(cycleProvided
              ? { [SETTING_INTERVAL_FIELD]: null, [SETTING_OFFSET_FIELD]: null }
              : {}),
          },
        });
      }

      // 8) Add NEW assets to custom template
      for (const newAssetData of newAssets) {
        // Use customName if provided, otherwise use default name
        const finalAssetName = newAssetData.customName?.trim() || newAssetData.name;
        const normalizedType = normalizeAssetTypeSlug(String(newAssetData.type ?? ""));
        if (!normalizedType || !assetTypeMap.has(normalizedType)) {
          throw new Error("INVALID_ASSET_TYPE");
        }

        const newAsset = await tx.templateSiteAsset.create({
          data: {
            templateId: customTemplate.id,
            type: normalizedType,
            name: finalAssetName,  // Use customName if provided
            url: newAssetData.url || null,
            description: newAssetData.description || null,
            isRequired: newAssetData.isRequired,
            defaultPostingFrequency:
              newAssetData.defaultPostingFrequency ?? 3,  // Default to 3 instead of null
            ...postingCycleFromInput(newAssetData),
            defaultIdealDurationMinutes:
              newAssetData.defaultIdealDurationMinutes ?? null,
            defaultIdealDurationMinutesForPosting:
              newAssetData.defaultIdealDurationMinutesForPosting ?? null,
          },
        });

        assetsAdded.push({
          assetId: newAsset.id,
          assetName: newAsset.name,
          assetType: newAsset.type,
          customNameUsed: !!newAssetData.customName,
        });

        // Create task for new asset
        const categoryName = resolveCategoryName(
          normalizeAssetTypeSlug(newAsset.type),
          assetTypeMap,
          CATEGORY_NAME_BY_TYPE
        );
        const categoryId = categoryIdByName.get(categoryName) ?? null;

        const newTask = {
          id: randomUUID(),
          name: `${newAsset.name} Task`,  // Will use the customName if it was provided
          assignmentId: assignment.id,
          clientId: assignment.clientId,
          templateSiteAssetId: newAsset.id,
          categoryId,
          dueDate: defaultDueDate,
          status: TaskStatus.pending,
          assignedToId: null,
          priority: TaskPriority.medium,
          idealDurationMinutes: newAsset.defaultIdealDurationMinutes ?? 30,
          notes: `[NEW ASSET] Added to custom template`,
        };

        await tx.task.create({ data: newTask });
        tasksCreated.push({
          taskId: newTask.id,
          taskName: newTask.name,
          assetId: newAsset.id,
          assetName: newAsset.name,
          type: "new",
        });

        // Create setting for new asset
        await tx.assignmentSiteAssetSetting.create({
          data: {
            assignmentId: assignment.id,
            templateSiteAssetId: newAsset.id,
            requiredFrequency: newAsset.defaultPostingFrequency ?? null,
            period: PeriodType.monthly,
            idealDurationMinutes: newAsset.defaultIdealDurationMinutes ?? null,
          },
        });
      }

      // Unchanged sites receive new IDs too. Keep both linked tasks and
      // dashboard-generated posting references aligned with their settings.
      const unchanged = new Map([...clonedAssetMap].filter(([id]) => !seenOldAssetIds.has(id)));
      for (const [prior, current] of aliases) {
        const target = unchanged.get(current);
        if (target != null) unchanged.set(prior, target);
      }
      await moveAssignmentTasks(tx, assignmentId, unchanged);

      // 9) Update assignment to use custom template
      await tx.assignment.update({
        where: { id: assignmentId },
        data: {
          templateId: customTemplate.id,
        },
      });

      // 10) Activity log
      await tx.activityLog.create({
        data: {
          id: crypto.randomUUID(),
          entityType: "Assignment",
          entityId: assignmentId,
          userId: actorId,
          action: "customize_template",
          details: {
            originalTemplateId: sourceTemplate.id,
            originalTemplateName: sourceTemplate.name,
            customTemplateId: customTemplate.id,
            customTemplateName: customTemplate.name,
            clientId: client.id,
            clientName: client.name,
            tasksCreated: tasksCreated.length,
            tasksArchived: tasksArchived.length,
            assetsAdded: assetsAdded.length,
            assetsReplaced: assetsReplaced.length,
            settingsMigrated: settingsMigrated.length, // Track migrated settings
            idempotencyKey: idempotencyKey || null, // Store for idempotency check
            details: {
              tasksCreated,
              tasksArchived,
              assetsAdded,
              assetsReplaced,
              settingsMigrated, // Include migration details
            },
          },
        },
      });

      // Return updated assignment
      return await tx.assignment.findUnique({
        where: { id: assignmentId },
        include: {
          client: true,
          template: {
            include: {
              sitesAssets: activeTemplateAssets,
              templateTeamMembers: {
                include: {
                  agent: {
                    select: {
                      id: true,
                      name: true,
                      email: true,
                      image: true,
                    },
                  },
                },
              },
            },
          },
          tasks: {
            where: tasksWithoutRemovedAssets,
            include: {
              assignedTo: true,
              category: true,
              templateSiteAsset: true,
            },
            orderBy: { createdAt: "desc" },
          },
          siteAssetSettings: {
            ...settingsWithoutRemovedAssets,
            include: {
              templateSiteAsset: true,
            },
          },
        },
      });
    }, { timeout: 30000 });

    if (!result) {
      throw new Error("Transaction returned null result");
    }

    // Check if operation was skipped due to idempotency
    if ("skipped" in result && result.skipped) {
      return NextResponse.json(
        {
          message: "Operation already completed (idempotency check)",
          skipped: true,
          previousOperation: result.previousOperation,
          assignment: result.assignment,
        },
        { status: 200 }
      );
    }

    return NextResponse.json(
      {
        message:
          "Custom template created and assignment updated successfully",
        assignment: result,
      },
      { status: 200 }
    );
  } catch (error: any) {
    if (error instanceof ClientUnavailable) return error.response();
    // Handle auth errors
    if (error?.message === "UNAUTHORIZED" || error?.message === "USER_NOT_FOUND" || error?.message === "FORBIDDEN") {
      const authError = getAuthErrorResponse(error);
      return NextResponse.json(
        { message: authError.message },
        { status: authError.status }
      );
    }

    if (error?.message === "ASSIGNMENT_NOT_FOUND") {
      return NextResponse.json(
        { message: "Assignment not found" },
        { status: 404 }
      );
    }
    if (error?.message === "NO_TEMPLATE_ATTACHED") {
      return NextResponse.json(
        { message: "Assignment has no template attached" },
        { status: 400 }
      );
    }
    if (error?.message === "CLIENT_NOT_FOUND") {
      return NextResponse.json(
        { message: "Client not found" },
        { status: 404 }
      );
    }
    if (error?.message === "DUPLICATE_REPLACEMENT") {
      return NextResponse.json(
        { message: "The same asset cannot be replaced more than once" },
        { status: 400 }
      );
    }
    if (error?.message === "INVALID_ASSET_TYPE") {
      return NextResponse.json(
        { message: "Invalid asset type provided" },
        { status: 400 }
      );
    }
    console.error("Customize template error:", error);
    return NextResponse.json(
      {
        message: "Failed to customize template",
        error: error.message,
      },
      { status: 500 }
    );
  }
}
