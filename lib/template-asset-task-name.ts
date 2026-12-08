import type { TaskStatus, TaskType } from "@prisma/client";

export const historicalAssetTaskStatuses: TaskStatus[] = [
  "completed",
  "qc_approved",
  "data_entered",
  "cancelled",
];

export const templateAssetTaskName = (assetName: string) => `${assetName} Task`;

export function currentAssetTaskName(task: {
  name: string;
  assignmentId: string | null;
  taskType: TaskType | null;
  status: TaskStatus;
  templateSiteAsset: { name: string } | null;
  category: { name: string } | null;
}) {
  if (
    !task.assignmentId ||
    !task.templateSiteAsset ||
    task.taskType === "customjob" ||
    historicalAssetTaskStatuses.includes(task.status) ||
    !task.name.endsWith(" Task") ||
    ["blog posting", "social activity", "social communication"].includes(
      task.category?.name.trim().toLowerCase() ?? ""
    )
  ) {
    return task.name;
  }

  // Older template edits changed the linked asset without renaming its default task.
  return templateAssetTaskName(task.templateSiteAsset.name);
}
