import type { Prisma } from "@prisma/client";

// Removed assets stay linked to historical tasks and client settings.
export const TEMPLATE_ASSET_REMOVED_FIELD = "templatesiteasset_field_05" as const;

export const activeTemplateAssetsWhere: Prisma.TemplateSiteAssetWhereInput = {
  OR: [
    { [TEMPLATE_ASSET_REMOVED_FIELD]: null },
    { [TEMPLATE_ASSET_REMOVED_FIELD]: false },
  ],
};

export const activeTemplateAssets = { where: activeTemplateAssetsWhere };

export const tasksWithoutRemovedAssets = {
  AND: [{
    OR: [
      { templateSiteAssetId: null },
      { templateSiteAsset: { is: activeTemplateAssetsWhere } },
    ],
  }],
} satisfies Prisma.TaskWhereInput;

export const settingsWithoutRemovedAssets = {
  where: { templateSiteAsset: { is: activeTemplateAssetsWhere } },
} satisfies Pick<Prisma.AssignmentSiteAssetSettingFindManyArgs, "where">;
