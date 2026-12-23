import type prisma from "./prisma";

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

// Older customizations moved settings but left task IDs pointing to earlier
// templates. Only follow recorded copies on this assignment's template chain.
export async function assignmentAssetHistory(
  tx: Pick<Tx, "activityLog">,
  assignmentId: string,
  templateId: string,
) {
  const logs = await tx.activityLog.findMany({
    where: { entityType: "Assignment", entityId: assignmentId, action: "customize_template" },
    select: { details: true },
    orderBy: { timestamp: "desc" },
  });
  const aliases = new Map<number, number>();
  let current = templateId;
  for (const log of logs) {
    const entry = log.details as {
      customTemplateId?: string;
      originalTemplateId?: string;
      details?: {
        assetsReplaced?: { oldAssetId: number }[];
        settingsMigrated?: { oldAssetId: number; newAssetId: number }[];
      };
    } | null;
    if (entry?.customTemplateId !== current || !entry.originalTemplateId) continue;
    const replaced = new Set(entry.details?.assetsReplaced?.map(r => r.oldAssetId));
    for (const { oldAssetId, newAssetId } of entry.details?.settingsMigrated ?? []) {
      if (replaced.has(oldAssetId)) continue;
      const target = current === templateId ? newAssetId : aliases.get(newAssetId);
      if (target != null) aliases.set(oldAssetId, target);
    }
    current = entry.originalTemplateId;
  }
  return aliases;
}

export async function moveAssignmentTasks(
  tx: Pick<Tx, "$executeRaw">,
  assignmentId: string,
  copies: Map<number, number>,
) {
  if (!copies.size) return;
  // Pass a single JSON value so the driver never has to expand SQL fragments.
  const mapping = JSON.stringify(Object.fromEntries(copies));
  await tx.$executeRaw`
    UPDATE "Task" AS t SET "templateSiteAssetId" = ids.value::int
    FROM jsonb_each_text(${mapping}::jsonb) AS ids
    WHERE t."assignmentId" = ${assignmentId}
      AND t."templateSiteAssetId" = ids.key::int
  `;
  await tx.$executeRaw`
    UPDATE "Task" AS t SET task_field_03 = ids.value::int
    FROM jsonb_each_text(${mapping}::jsonb) AS ids
    WHERE t."assignmentId" = ${assignmentId}
      AND t.task_field_03 = ids.key::int
      AND t.id ~ '^task_(dep|dem|desc)_'
  `;
}
