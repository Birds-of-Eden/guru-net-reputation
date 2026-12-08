import type { Prisma } from "@prisma/client";

// Persist successful onboarding claims in the existing unused template column.
export const ONBOARDING_TEMPLATE_USED_FIELD = "template_field_05" as const;

export const unusedOnboardingTemplateWhere: Prisma.TemplateWhereInput = {
  OR: [
    { [ONBOARDING_TEMPLATE_USED_FIELD]: null },
    { [ONBOARDING_TEMPLATE_USED_FIELD]: false },
  ],
  assignments: { none: { clientId: { not: null } } },
};

export function getPendingTemplateId(value: Prisma.JsonValue) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const id = value.pendingTemplateId;
  return typeof id === "string" ? id.trim() : "";
}
