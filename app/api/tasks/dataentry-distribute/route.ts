// app/api/tasks/distribute/route.ts

import { NextResponse } from "next/server";
import { NotificationType } from "@prisma/client";
import prisma from "@/lib/prisma";
import { POST_PREFIX, COMMUNICATION_PREFIX } from "@/lib/data-entry-posting";
import { tasksWithoutRemovedAssets } from "@/lib/template-site-assets";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const {
      clientId,
      assignments: requested,
    }: {
      clientId: string;
      // UI sends the same ISO date for each item, but we accept per-assignment dueDate
      assignments: {
        taskId: string;
        agentId: string;
        note?: string;
        dueDate?: string;
      }[];
    } = body;

    if (!clientId || !Array.isArray(requested)) {
      return NextResponse.json(
        { message: "Invalid request data" },
        { status: 400 }
      );
    }

    // Stale tabs can still replay the old second POST after generation.
    // The generator owns initial assignment and recovery for these two IDs.
    // Explicit reassignment via PUT and ordinary tasks are unaffected.
    const assignments = requested.filter(({ taskId }) =>
      !taskId.startsWith(POST_PREFIX) && !taskId.startsWith(COMMUNICATION_PREFIX)
    );
    if (!assignments.length) {
      return NextResponse.json({
        message: "No changes. Retry posting generation to recover unassigned tasks.",
        assignedTasks: 0, assignments: [],
      });
    }
    const agentIds = Array.from(new Set(assignments.map((a) => a.agentId)));
    const [client, agents] = await Promise.all([
      prisma.client.findUnique({
        where: { id: clientId },
        select: { name: true },
      }),
      prisma.user.findMany({
        where: { id: { in: agentIds } },
        select: { id: true, name: true, firstName: true, lastName: true, email: true },
      }),
    ]);
    const clientName = client?.name || "Client";
    const agentNameById = new Map(
      agents.map((a) => [
        a.id,
        a.name ||
          `${a.firstName ?? ""} ${a.lastName ?? ""}`.trim() ||
          a.email ||
          "Agent",
      ])
    );
    const formatDueDate = (dueDate?: string) => {
      if (!dueDate) return null;
      const d = new Date(dueDate);
      if (Number.isNaN(d.getTime())) return null;
      return d.toLocaleDateString();
    };

    // Run everything atomically
    const result = await prisma.$transaction(async (tx) => {
      // 1) Update each task (agent/status/notes/dueDate)
      const updatePromises = assignments.map(
        ({ taskId, agentId, note, dueDate }) => {
          let parsedDue: Date | null = null;
          if (dueDate) {
            const d = new Date(dueDate);
            if (!isNaN(d.getTime())) parsedDue = d;
          }

          return tx.task.update({
            where: { id: taskId, ...tasksWithoutRemovedAssets },
            data: {
              assignedToId: agentId,
              status: "pending", // reset when (re)assigning
              notes: note || "",
              ...(parsedDue ? { dueDate: parsedDue } : {}), // ✅ write due date
              updatedAt: new Date(),
            },
          });
        }
      );

      const updatedTasks = await Promise.all(updatePromises);

      // 2) Activity logs (include due date for traceability)
      const activityLogPromises = assignments.map(
        ({ taskId, agentId, dueDate }) =>
          tx.activityLog.create({
            data: {
              id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
              entityType: "Task",
              entityId: taskId,
              userId: agentId,
              action: "task_assigned",
              details: {
                clientId,
                assignedAt: new Date().toISOString(),
                assignedBy: "system",
                ...(dueDate ? { dueDate } : {}),
              },
            },
          })
      );
      await Promise.all(activityLogPromises);

      // 3) Update/initialize ClientTeamMember counters
      const agentIds = [...new Set(assignments.map(({ agentId }) => agentId))];
      for (const agentId of agentIds) {
        const countForAgent = assignments.filter(
          (a) => a.agentId === agentId
        ).length;

        const existing = await tx.clientTeamMember.findUnique({
          where: { clientId_agentId: { clientId, agentId } },
        });

        if (existing) {
          await tx.clientTeamMember.update({
            where: { clientId_agentId: { clientId, agentId } },
            data: { assignedTasks: { increment: countForAgent } },
          });
        } else {
          await tx.clientTeamMember.create({
            data: {
              clientId,
              agentId,
              assignedTasks: countForAgent,
              assignedDate: new Date(),
            },
          });
        }
      }

      return updatedTasks;
    });

    // 4) Notifications (mention due date if present)
    const notificationPromises = assignments.map(
      ({ taskId, agentId, dueDate }) => {
        const assigneeName = agentNameById.get(agentId) || "Agent";
        const dueLabel = formatDueDate(dueDate);
        return prisma.notification.create({
          data: {
            userId: agentId,
            taskId,
            type: NotificationType.general,
            message: `${assigneeName} has been assigned a new task for ${clientName}${
              dueLabel ? ` (due ${dueLabel})` : ""
            }.`,
            createdAt: new Date(),
          },
        });
      }
    );
    await Promise.all(notificationPromises);

    return NextResponse.json({
      message: "Tasks distributed successfully",
      assignedTasks: result.length,
      assignments,
    });
  } catch (error) {
    console.error("Error distributing tasks:", error);
    return NextResponse.json(
      {
        message: "Failed to distribute tasks",
        error: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  try {
    const body = await request.json();

    // ---------- who is doing it (optional) ----------
    let reassignedBy: string | null = null;
    if (body.reassignedById || body.reassignedByEmail) {
      const user = await prisma.user.findUnique({
        where: body.reassignedById
          ? { id: body.reassignedById }
          : { email: body.reassignedByEmail },
        select: { id: true, email: true },
      });
      reassignedBy = user?.id ?? user?.email ?? null;
    }

    // ---------- SINGLE-TASK SHAPE ----------
    if (body.taskId && body.newAgentId) {
      const { taskId, newAgentId, reassignNotes } = body as {
        taskId: string;
        newAgentId: string;
        reassignNotes?: string;
      };

      // load the task to know fromAgent & clientId
      const task = await prisma.task.findUnique({
        where: { id: taskId },
        select: { id: true, assignedToId: true, clientId: true },
      });
      if (!task) {
        return NextResponse.json(
          { message: "Task not found" },
          { status: 404 }
        );
      }

      const fromAgentId = task.assignedToId;
      const toAgentId = newAgentId;
      const clientId = task.clientId;
      const adminManagers = await prisma.user.findMany({
        where: { role: { name: { in: ["admin", "manager"] } } },
        select: { id: true },
      });
      const [client, toUser] = await Promise.all([
        clientId
          ? prisma.client.findUnique({
              where: { id: clientId },
              select: { name: true },
            })
          : Promise.resolve(null),
        toAgentId
          ? prisma.user.findUnique({
              where: { id: toAgentId },
              select: {
                id: true,
                name: true,
                firstName: true,
                lastName: true,
                email: true,
              },
            })
          : Promise.resolve(null),
      ]);
      const clientName = client?.name || "Client";
      const assigneeName =
        toUser?.name ||
        `${toUser?.firstName ?? ""} ${toUser?.lastName ?? ""}`.trim() ||
        toUser?.email ||
        "Agent";

      await prisma.$transaction(async (tx) => {
        // update task
        await tx.task.update({
          where: { id: taskId, ...tasksWithoutRemovedAssets },
          data: {
            assignedToId: toAgentId,
            status: "pending",
            reassignNotes: reassignNotes ?? "",
            actualDurationMinutes: null,
            completionLink: null,
            completedAt: null,
            updatedAt: new Date(),
          },
        });

        // Removed assignment update logic as the current schema does not include cycleId or agentId on Assignment

        // activity log
        await tx.activityLog.create({
          data: {
            id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
            entityType: "Task",
            entityId: taskId,
            userId: toAgentId,
            action: "task_reassigned",
            details: {
              clientId,
              reassignedAt: new Date().toISOString(),
              reassignedTo: toAgentId,
              reassignedFrom: fromAgentId ?? null,
              reassignedBy: reassignedBy ?? "system",
              reassignNotes: reassignNotes ?? null,
            },
          },
        });

        // ... existing counter logic ...
        if (clientId) {
          if (fromAgentId && fromAgentId !== toAgentId) {
            const existing = await tx.clientTeamMember.findUnique({
              where: { clientId_agentId: { clientId, agentId: fromAgentId } },
              select: { assignedTasks: true },
            });
            if (existing) {
              await tx.clientTeamMember.update({
                where: { clientId_agentId: { clientId, agentId: fromAgentId } },
                data: {
                  assignedTasks: Math.max(0, (existing.assignedTasks ?? 0) - 1),
                },
              });
            }
          }
          const dest = await tx.clientTeamMember.findUnique({
            where: { clientId_agentId: { clientId, agentId: toAgentId } },
            select: { assignedTasks: true },
          });
          if (dest) {
            await tx.clientTeamMember.update({
              where: { clientId_agentId: { clientId, agentId: toAgentId } },
              data: { assignedTasks: (dest.assignedTasks ?? 0) + 1 },
            });
          } else {
            await tx.clientTeamMember.create({
              data: {
                clientId,
                agentId: toAgentId,
                assignedTasks: 1,
                assignedDate: new Date(),
              },
            });
          }
        }
      });

      // ... existing notification logic ...
      const notifs: Promise<any>[] = [
        prisma.notification.create({
          data: {
            userId: toAgentId,
            taskId,
            type: NotificationType.general,
            message: `${assigneeName} has been reassigned a task for ${clientName}.`,
            createdAt: new Date(),
          },
        }),
      ];
      if (fromAgentId && fromAgentId !== toAgentId) {
        notifs.push(
          prisma.notification.create({
            data: {
              userId: fromAgentId,
              taskId,
              type: NotificationType.general,
              message: "A task previously assigned to you has been reassigned.",
              createdAt: new Date(),
            },
          })
        );
      }
      if (adminManagers.length) {
        notifs.push(
          prisma.notification.createMany({
            data: adminManagers.map((u) => ({
              userId: u.id,
              taskId,
              type: NotificationType.general,
              message: "A task has been reassigned.",
              createdAt: new Date(),
            })),
          })
        );
      }
      await Promise.all(notifs);

      return NextResponse.json({
        message: "Task reassigned",
        taskId,
        reassignedFrom: fromAgentId ?? null,
        reassignedTo: toAgentId,
      });
    }

    // ---------- BULK SHAPE ----------
    if (Array.isArray(body.reassignments) && body.reassignments.length) {
      const { clientId, reassignments } = body as {
        clientId: string;
        reassignments: {
          taskId: string;
          toAgentId: string;
          reassignNotes?: string;
        }[];
      };

      // ... existing bulk reassignment logic remains the same ...
      const taskIds = [...new Set(reassignments.map((r) => r.taskId))];
      const existingTasks = await prisma.task.findMany({
        where: { id: { in: taskIds } },
        select: { id: true, assignedToId: true },
      });
      const map = new Map(existingTasks.map((t) => [t.id, t.assignedToId]));

      await prisma.$transaction(async (tx) => {
        // update tasks
        await Promise.all(
          reassignments.map(({ taskId, toAgentId, reassignNotes }) =>
            tx.task.update({
              where: { id: taskId, ...tasksWithoutRemovedAssets },
              data: {
                assignedToId: toAgentId,
                status: "pending",
                reassignNotes: reassignNotes ?? "",
                actualDurationMinutes: null,
                completionLink: null,
                completedAt: null,
                updatedAt: new Date(),
              },
            })
          )
        );

        // logs
        await Promise.all(
          reassignments.map(({ taskId, toAgentId, reassignNotes }) =>
            tx.activityLog.create({
              data: {
                id: `log_${Date.now()}_${Math.random()
                  .toString(36)
                  .slice(2, 9)}`,
                entityType: "Task",
                entityId: taskId,
                userId: toAgentId,
                action: "task_reassigned",
                details: {
                  clientId,
                  reassignedAt: new Date().toISOString(),
                  reassignedTo: toAgentId,
                  reassignedFrom: map.get(taskId) ?? null,
                  reassignedBy: reassignedBy ?? "system",
                  reassignNotes: reassignNotes ?? null,
                },
              },
            })
          )
        );
      });

      // Notify admins/managers about each reassignment
      const adminManagers = await prisma.user.findMany({
        where: { role: { name: { in: ["admin", "manager"] } } },
        select: { id: true },
      });
      if (adminManagers.length) {
        const data = reassignments.flatMap(({ taskId }) =>
          adminManagers.map((u) => ({
            userId: u.id,
            taskId,
            type: NotificationType.general,
            message: "A task has been reassigned.",
            createdAt: new Date(),
          }))
        );
        if (data.length) {
          await prisma.notification.createMany({ data });
        }
      }

      return NextResponse.json({
        message: "Tasks re-distributed",
        summary: { updatedTasks: reassignments.length },
      });
    }

    // shape didn't match
    return NextResponse.json(
      { message: "Invalid request data" },
      { status: 400 }
    );
  } catch (err) {
    console.error("Error re-distributing tasks:", err);
    return NextResponse.json(
      {
        message: "Failed to re-distribute tasks",
        error: err instanceof Error ? err.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
