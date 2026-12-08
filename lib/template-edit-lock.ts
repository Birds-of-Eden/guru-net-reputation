import type { Prisma } from "@prisma/client";

export const TEMPLATE_POSTING_LOCK_MESSAGE =
  "This template is locked because Blog Posting or Social Activity tasks have been generated.";

export function templatePostingTasksWhere(templateId: string): Prisma.TaskWhereInput {
  return {
    category: { name: { in: ["Blog Posting", "Social Activity"], mode: "insensitive" } },
    OR: [{ assignment: { templateId } }, { templateSiteAsset: { templateId } }],
  };
}
