import prisma from "@/lib/prisma";

type Summary = {
  clientId: string;
  total: number;
  social: number;
  socialDone: number;
  web: number;
  webDone: number;
  other: number;
  otherDone: number;
  activity: number;
  activityDone: number;
  blog: number;
  blogDone: number;
  dueDates: number[] | null;
  firstUnassigned: boolean | null;
  firstDue: number | null;
  nextDue: number | null;
  hasAssigned: boolean | null;
  lastAssigned: number | null;
};

// Keep task details and assignee records out of the distribution grid.
// Match tasksWithoutRemovedAssets, including tasks without a linked asset.
export async function distributionStats(clientIds: string[]) {
  const rows = await prisma.$queryRaw<Summary[]>`
    WITH work AS (
      SELECT t."clientId", t."dueDate", a.type AS asset, c.name AS category,
        (extract(epoch FROM t."dueDate") * 1000)::float8 AS due_ms,
        t.status = 'qc_approved' AS approved,
        t.status IN ('completed', 'qc_approved') AS done,
        c.name IN ('Social Activity', 'Blog Posting') AS posting,
        t."assignedToId" IS NOT NULL AS assigned,
        CASE WHEN c.name IN ('Social Activity', 'Blog Posting')
          THEN t.name ~ '-[[:space:]]*0*1[[:space:]]*$' END AS first_cycle
      FROM "Task" t
      LEFT JOIN "TemplateSiteAsset" a ON a.id = t."templateSiteAssetId"
      LEFT JOIN "TaskCategory" c ON c.id = t."categoryId"
      WHERE t."clientId" = ANY(${clientIds}::text[])
        AND a.templatesiteasset_field_05 IS NOT TRUE
    )
    SELECT "clientId", count(*)::int AS total,
      count(*) FILTER (WHERE asset = 'social_site')::int AS social,
      count(*) FILTER (WHERE asset = 'social_site' AND approved)::int AS "socialDone",
      count(*) FILTER (WHERE asset = 'web2_site')::int AS web,
      count(*) FILTER (WHERE asset = 'web2_site' AND approved)::int AS "webDone",
      count(*) FILTER (WHERE asset = 'other_asset')::int AS other,
      count(*) FILTER (WHERE asset = 'other_asset' AND approved)::int AS "otherDone",
      count(*) FILTER (WHERE category = 'Social Activity')::int AS activity,
      count(*) FILTER (WHERE category = 'Social Activity' AND done)::int AS "activityDone",
      count(*) FILTER (WHERE category = 'Blog Posting')::int AS blog,
      count(*) FILTER (WHERE category = 'Blog Posting' AND done)::int AS "blogDone",
      -- Only the last 7 and next 30 days are filterable. Allow for local time zones.
      array_agg(DISTINCT due_ms) FILTER (
        WHERE "dueDate" BETWEEN (now() AT TIME ZONE 'UTC') - interval '10 days'
          AND (now() AT TIME ZONE 'UTC') + interval '33 days'
      ) AS "dueDates",
      bool_and(NOT assigned) FILTER (WHERE first_cycle) AS "firstUnassigned",
      min(due_ms) FILTER (WHERE first_cycle) AS "firstDue",
      min(due_ms) FILTER (WHERE posting AND NOT assigned) AS "nextDue",
      bool_or(assigned) FILTER (WHERE posting) AS "hasAssigned",
      max(due_ms) FILTER (WHERE posting AND assigned) AS "lastAssigned"
    FROM work GROUP BY "clientId"
  `;

  const byId = new Map(rows.map((row) => [row.clientId, row]));
  return new Map(clientIds.map((id) => {
    const row = byId.get(id);
    const totalTasks = row ? row.social + row.web + row.other : 0;
    const completedTasks = row ? row.socialDone + row.webDone + row.otherDone : 0;
    const totalPostingTasks = row ? row.activity + row.blog : 0;
    const completedPostingTasks = row ? row.activityDone + row.blogDone : 0;
    const actionable = row?.firstUnassigned ? row.firstDue : row?.nextDue;
    const showAssigned = row?.hasAssigned && !row.firstUnassigned;
    const display = showAssigned ? row.lastAssigned : actionable;
    return [id, {
      totalTaskCount: row?.total ?? 0,
      postingTasksCreated: totalPostingTasks > 0,
      existingPostingTasksCount: totalPostingTasks,
      dueDates: row?.dueDates ?? [],
      actionableTime: actionable ?? null,
      postingDue: display != null ? {
        time: display,
        label: row?.firstUnassigned ? "First Assignment Date:"
          : showAssigned ? "Last Assigned Date:" : "Assignment Due Date:",
      } : null,
      taskStats: {
        totalTasks,
        completedTasks,
        isReadyForTaskCreation: totalTasks > 0 && totalTasks === completedTasks,
        assetTypes: {
          social_site: { total: row?.social ?? 0, completed: row?.socialDone ?? 0 },
          web2_site: { total: row?.web ?? 0, completed: row?.webDone ?? 0 },
          other_asset: { total: row?.other ?? 0, completed: row?.otherDone ?? 0 },
        },
        posting: {
          totalPostingTasks,
          completedPostingTasks,
          isAllPostingCompleted: totalPostingTasks > 0 && totalPostingTasks === completedPostingTasks,
          categories: {
            "Social Activity": { total: row?.activity ?? 0, completed: row?.activityDone ?? 0 },
            "Blog Posting": { total: row?.blog ?? 0, completed: row?.blogDone ?? 0 },
          },
        },
      },
    }] as const;
  }));
}
