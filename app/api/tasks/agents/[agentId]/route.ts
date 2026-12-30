import { activePause, displayTask, timerPolicy, type TimerRecord } from "@/lib/task-pause";
// app/api/tasks/agents/[agentId]/route.ts

import { type NextRequest, NextResponse } from "next/server";
import { NotificationType } from "@prisma/client";
import { realtime } from "@/lib/realtime/server";
import prisma from "@/lib/prisma";
import { tasksWithoutRemovedAssets } from "@/lib/template-site-assets";

export const runtime = "nodejs";

function isPrivateIp(ip: string) {
  if (ip === "::1") return true;
  if (ip.startsWith("127.")) return true;
  if (ip.startsWith("0.")) return true;
  const [a, b] = ip.split(".").map((n) => parseInt(n, 10));
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

// Utility function → Performance Rating auto-calc
function calculatePerformanceRating(
  ideal: number,
  actual: number
): "Excellent" | "Good" | "Average" | "Lazy" {
  if (actual <= ideal * 0.9) return "Excellent"; // ≤ 90%
  if (actual <= ideal * 0.95) return "Good"; // >90% && ≤95%
  if (actual <= ideal) return "Average"; // >95% && ≤100%
  return "Lazy"; // >100%
}

// ---------------- GET ----------------
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ agentId: string }> }
) {
  try {
    const { agentId } = await params;

    const rows = await prisma.task.findMany({
      where: { assignedToId: agentId, ...tasksWithoutRemovedAssets },
      include: {
        client: { select: { id: true, name: true, status: true } },
        assignment: {
          include: {
            client: { select: { id: true, name: true, avatar: true, status: true } },
            template: { select: { id: true, name: true } },
          },
        },
        templateSiteAsset: {
          select: { id: true, name: true, type: true, url: true },
        },
        category: { select: { id: true, name: true } },
        assignedTo: {
          select: {
            id: true,
            role: { select: { role_field_05: true, role_field_04: true } },
            firstName: true,
            lastName: true,
            email: true,
            image: true,
          },
        },
        // `comments` used to be included for every task; no caller reads it
        // (social-activity pages), and it made this unbounded list much heavier.
      },
      orderBy: [{ status: "asc" }, { priority: "desc" }, { dueDate: "asc" }],
    });

    const tasks = rows.map((row) => {
      const task = displayTask(row);
      const pause = Array.isArray(task.pauseReasons) ? activePause(task.pauseReasons as TimerRecord[]) : undefined;
      const policy = timerPolicy(task.assignedTo, pause);
      const { role: _policy, ...assignedTo } = task.assignedTo ?? {};
      return { ...task, assignedTo: task.assignedTo ? assignedTo : null, ...policy };
    });
    const stats = {
      paused: tasks.filter(t => t.status === "paused").length,
      total: tasks.length,
      pending: tasks.filter((t) => t.status === "pending").length,
      inProgress: tasks.filter((t) => t.status === "in_progress").length,
      completed: tasks.filter((t) => t.status === "completed").length,
      overdue: tasks.filter((t) => t.status === "overdue").length,
      cancelled: tasks.filter((t) => t.status === "cancelled").length,
    };

    return NextResponse.json({ tasks, stats });
  } catch (error: any) {
    console.error("Error fetching agent tasks:", error);
    return NextResponse.json(
      { error: "Failed to fetch agent tasks", message: error.message },
      { status: 500 }
    );
  }
}

// ---------------- PATCH ----------------
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ agentId: string }> }
) {
  try {
    const { agentId } = await params;
    const body = await request.json();

    const {
      taskId,
      status,
      completionLink,
      username,
      email,
      password,
      actualDurationMinutes,
      notes,
      taskCompletionJson,
    }: {
      taskId: string;
      status: "pending" | "in_progress" | "completed" | "overdue" | "cancelled";
      completionLink?: string;
      username?: string;
      email?: string;
      password?: string;
      actualDurationMinutes?: number;
      notes?: string | null;
      taskCompletionJson?: any;
    } = body;

    if (!taskId || !status) {
      return NextResponse.json(
        { error: "Task ID and status are required" },
        { status: 400 }
      );
    }

    // Verify task ownership
    const task = await prisma.task.findFirst({
      where: { id: taskId, assignedToId: agentId },
      select: { id: true, idealDurationMinutes: true, status: true, pauseReasons: true },
    });

    if (!task) {
      return NextResponse.json(
        { error: "Task not found or not assigned to this agent" },
        { status: 404 }
      );
    }

    // Performance Rating Logic
    let performanceRating:
      | "Excellent"
      | "Good"
      | "Average"
      | "Lazy"
      | undefined;
    if (typeof actualDurationMinutes === "number") {
      performanceRating = calculatePerformanceRating(
        task.idealDurationMinutes ?? 30,
        actualDurationMinutes
      );
    }

    // If a completion link is provided, validate its reachability first
    if (typeof completionLink === "string" && completionLink.trim()) {
      try {
        await completionLink.trim();
      } catch (e: any) {
        return NextResponse.json(
          {
            error: "Invalid completion link",
            message: e.message || "URL check failed",
          },
          { status: 400 }
        );
      }
    }

    if (status === "in_progress" && task.status !== "in_progress") {
      return NextResponse.json({ message: "Use the task timer to start work." }, { status: 409 });
    }
    // Completion ends the timer, so it must be allowed even if the persisted
    // task still carries an active pause record (for example after a stale
    // timer snapshot). The pause endpoint remains the only way to pause/resume.
    if (String(status) === "paused" || (status !== "completed" && displayTask(task).status === "paused")) {
      return NextResponse.json({ message: "Use the timer to pause or resume first." }, { status: 409 });
    }
    // Update task
    const updatedTask = await prisma.task.update({
      where: { id: taskId, status: task.status },
      data: {
        status,
        ...(status === "completed" && { completedAt: new Date() }),
        ...(typeof performanceRating !== "undefined" && { performanceRating }),
        ...(typeof completionLink === "string" &&
          completionLink.trim().length > 0 && {
            completionLink: completionLink.trim(),
            ...(typeof username === "string" &&
              username.trim().length > 0 && { username: username.trim() }),
            ...(typeof email === "string" &&
              email.trim().length > 0 && { email: email.trim() }),
            ...(typeof password === "string" &&
              password.trim().length > 0 && { password }),
          }),
        ...(typeof actualDurationMinutes === "number" && {
          actualDurationMinutes,
        }),
        ...(typeof notes === "string"
          ? { notes: notes.trim() || null }
          : notes === null
          ? { notes: null }
          : {}),
        ...(taskCompletionJson !== undefined && { taskCompletionJson }),
      },
      select: {
        id: true,
        name: true,
        status: true,
        priority: true,
        dueDate: true,
        createdAt: true,
        completedAt: true,
        completionLink: true,
        email: true,
        username: true,
        password: true,
        notes: true,
        reassignNotes: true,
        actualDurationMinutes: true,
        idealDurationMinutes: true,
        categoryId: true,
        templateSiteAssetId: true,
        assignedToId: true,
        assignment: { include: { client: true } },
        templateSiteAsset: { select: { id: true, name: true, type: true } },
        category: { select: { id: true, name: true } },
        assignedTo: {
          select: { id: true, firstName: true, lastName: true, email: true },
        },
      },
    });

    // Activity log for status update
    try {
      const log = await prisma.activityLog.create({
        data: {
          id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
          entityType: "Task",
          entityId: updatedTask.id,
          userId: agentId,
          action: "task_status_update",
          details: {
            previousStatus: task.status,
            newStatus: updatedTask.status,
            performanceRating:
              typeof performanceRating !== "undefined"
                ? performanceRating
                : undefined,
            actualDurationMinutes:
              typeof actualDurationMinutes === "number"
                ? actualDurationMinutes
                : undefined,
            completionLink: updatedTask.completionLink || undefined,
            username: updatedTask.username || undefined,
            email: updatedTask.email || undefined,
            updatedAt: new Date().toISOString(),
          },
        },
      });
      // Realtime broadcast for activity
      try {
        await realtime.trigger("activity", "activity:new", {
          id: log.id,
          entityType: log.entityType,
          entityId: log.entityId,
          action: log.action,
          details: log.details,
          timestamp: (log as any).timestamp ?? new Date().toISOString(),
        });
      } catch {}
    } catch (e) {
      console.warn("Failed to write activityLog for task status update", e);
    }

    // ✅ Notify Admins (সব status এ)
    const adminAndManagers = await prisma.user.findMany({
      where: { role: { name: { in: ["admin", "manager"] } } },
      select: { id: true },
    });

    // ✅ Notify QC (শুধু completed এ)
    let qcUsers: Array<{ id: string }> = [];
    if (status === "completed") {
      const agent = await prisma.user.findUnique({
        where: { id: agentId },
        select: { qcId: true },
      });
      if (agent?.qcId) {
        qcUsers = [{ id: agent.qcId }];
      }
    }

    // যদি কারো notify করার থাকে
    const notifyUsers = Array.from(
      new Map([...adminAndManagers, ...qcUsers].map((u) => [u.id, u])).values()
    );

    if (notifyUsers.length > 0) {
      const humanStatus: Record<string, string> = {
        pending: "Pending",
        in_progress: "In Progress",
        completed: "Completed",
        overdue: "Overdue",
        cancelled: "Cancelled",
      };

      const agentName =
        [updatedTask.assignedTo?.firstName, updatedTask.assignedTo?.lastName]
          .filter(Boolean)
          .join(" ") ||
        updatedTask.assignedTo?.email ||
        "Agent";

      let message = `${agentName} updated task "${updatedTask.name}" → ${
        humanStatus[updatedTask.status] ?? updatedTask.status
      }.`;

      if (typeof performanceRating !== "undefined") {
        message += ` Performance: ${performanceRating}.`;
      }

      if (typeof actualDurationMinutes === "number") {
        message += ` Actual: ${actualDurationMinutes} min.`;
      }

      if (updatedTask.completionLink) {
        message += ` Link: ${updatedTask.completionLink}`;
        if (updatedTask.username)
          message += ` Username: ${updatedTask.username}`;
        if (updatedTask.email) message += ` Email: ${updatedTask.email}`;
        // if (updatedTask.password)
        //   message += ` Password: ${updatedTask.password}`;
      }

      const notifType: NotificationType =
        typeof performanceRating !== "undefined" ? "performance" : "general";

      await prisma.notification.createMany({
        data: notifyUsers.map((u) => ({
          userId: u.id,
          taskId: updatedTask.id,
          type: notifType,
          message,
        })),
      });
    }

    return NextResponse.json(updatedTask);
  } catch (error: any) {
    console.error("Error updating task:", error);
    return NextResponse.json(
      { error: "Failed to update task", message: error.message },
      { status: 500 }
    );
  }
}
