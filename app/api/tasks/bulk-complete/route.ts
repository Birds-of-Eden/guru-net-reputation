import { NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { reviewAccess } from "@/lib/qc-posting";
import { PostingError } from "@/lib/data-entry-posting";
import { tasksWithoutRemovedAssets } from "@/lib/template-site-assets";
import { openStatuses, rowErrors } from "@/lib/bulk-completion";

const id = z.string().trim().min(1).max(255);
const schema = z.object({
  clientId: id,
  categoryId: id.nullable(),
  agentId: id,
  completedAt: z.iso.datetime(),
  reviewed: z.literal(true),
  rows: z.array(z.object({
    taskId: id,
    updatedAt: z.iso.datetime(),
    link: z.string().trim().max(4096),
    username: z.string().trim().max(512),
    email: z.string().trim().max(320),
    password: z.string().max(2048),
  })).min(1).max(200),
});

export async function POST(request: Request) {
  try {
    const actor = await reviewAccess();
    if (actor.independentReview) throw new PostingError("Data Entry access required", 403);
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new PostingError("Check the category, agent, date and reviewed rows.");
    const { clientId, categoryId, agentId, rows } = parsed.data;
    const completedAt = new Date(parsed.data.completedAt);
    if (+completedAt > Date.now()) throw new PostingError("Completion cannot be in the future.");
    if (rowErrors(rows).some(Boolean)) throw new PostingError("Invalid or duplicate links or tasks.");

    await prisma.$transaction(async tx => {
      const agent = await tx.user.findFirst({
        where: { id: agentId, role: { name: "agent" }, status: "active" },
        select: { name: true, email: true },
      });
      if (!agent) throw new PostingError("Select an active agent.");
      const agentName = agent.name || agent.email;
      const now = new Date().toISOString();
      const scope = {
        ...tasksWithoutRemovedAssets,
        assignedToId: actor.id,
        categoryId,
        status: { in: [...openStatuses] },
        OR: [{ clientId }, { clientId: null, assignment: { clientId } }],
      };
      const tasks = await tx.task.findMany({
        where: { ...scope, id: { in: rows.map(r => r.taskId) } },
        select: { id: true, name: true, idealDurationMinutes: true, status: true },
      });
      const conflict = () => new PostingError("Tasks changed or are unavailable. Refresh and review again.", 409);
      if (tasks.length !== rows.length) throw conflict();
      const byId = new Map(tasks.map(task => [task.id, task]));
      for (const row of rows) {
        const task = byId.get(row.taskId);
        if (!task) throw conflict();
        // Compare the revision reviewed by the operator before reassigning.
        const result = await tx.task.updateMany({
          where: { ...scope, id: task.id, updatedAt: new Date(row.updatedAt) },
          data: {
            assignedToId: agentId, completedAt, status: "qc_approved",
            reassignNotes: "Reassigned to actual performer by data_entry",
            actualDurationMinutes: task.idealDurationMinutes,
            completionLink: row.link,
            email: row.email || undefined, username: row.username || undefined,
            password: row.password || undefined,
            dataEntryReport: {
              submittedByUserId: actor.id, completedByUserId: agentId,
              completedByName: agentName, completedBy: now, completedAt: parsed.data.completedAt,
              status: "Completed by " + agentName,
            },
            performanceRating: "Good", qcTotalScore: 60,
            qcReview: {
              timerScore: 60, keyword: 0, contentQuality: 0, image: 0, seo: 0,
              grammar: 0, humanization: 0, total: 60, reviewerId: actor.id,
              reviewedAt: now, notes: "Done by agent: " + agentId,
            },
          },
        });
        if (result.count !== 1) throw conflict();
      }
      await tx.activityLog.createMany({
        data: tasks.map(t => ({
          id: crypto.randomUUID(), entityType: "Task", entityId: t.id,
          userId: actor.id, action: "bulk_complete_qc_approve",
          details: { previousStatus: t.status, agentId, clientId, completedAt: parsed.data.completedAt },
        })),
      });
      const admins = await tx.user.findMany({
        where: { role: { name: { in: ["admin", "manager"] } }, status: "active" },
        select: { id: true },
      });
      await tx.notification.createMany({
        data: [agentId, ...admins.map(a => a.id)].map(userId => ({
          userId, type: "performance" as const,
          message: `${tasks.length} tasks by ${agentName} were QC approved. Rating: Good. Score: 60%.`,
        })),
      });
    }, { timeout: 30000 });
    return NextResponse.json({ approved: rows.length });
  } catch (error) {
    if (error instanceof PostingError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    return NextResponse.json({ error: "Bulk completion failed. Refresh before retrying." }, { status: 500 });
  }
}
