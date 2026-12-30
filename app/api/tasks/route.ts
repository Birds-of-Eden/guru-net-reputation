import { approvalPage, approvalRows } from "@/lib/task-approvals";
// app/api/tasks/route.ts

import { getAuthUser } from "@/lib/getAuthUser";
import { permits, APPROVE_PAUSE, APPROVE_RESUME } from "@/lib/role-policy";
import { approvalRole, timerPolicy, activePause, displayTask, type TimerRecord } from "@/lib/task-pause";
import { visibleClient } from "@/lib/client-status";
import { NextResponse } from "next/server";
import { startOfDay, endOfDay } from "date-fns";
import prisma from "@/lib/prisma";
import { tasksWithoutRemovedAssets } from "@/lib/template-site-assets";

// ========== READ TASKS WITH DATE RANGE & FILTERS ==========
export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);

    const startDate = searchParams.get("startDate");
    const endDate = searchParams.get("endDate");
    const clientId = searchParams.get("clientId");
    const packageId = searchParams.get("packageId");
    const status = searchParams.get("status");
    const assignedToId = searchParams.get("assignedToId");

    // ⭐ NEW: QC SUPERVISOR FILTER
    const qcSupervisorId = searchParams.get("qcSupervisorId");

    // -------- Optional query tuning --------
    const sortByParam = searchParams.get("sortBy") || "dueDate";
    const sortDirParam =
      (searchParams.get("sortDir") || "asc").toLowerCase() === "desc"
        ? "desc"
        : "asc";
    const limitParam = Number.parseInt(searchParams.get("limit") || "100", 10);
    const rangeByParam =
      searchParams.get("rangeBy") ||
      searchParams.get("rangeField") ||
      "dueDate";

    const SORT_FIELDS: Record<
      string,
      "dueDate" | "updatedAt" | "createdAt" | "completedAt"
    > = {
      duedate: "dueDate",
      dueDate: "dueDate",
      updatedat: "updatedAt",
      updatedAt: "updatedAt",
      createdat: "createdAt",
      createdAt: "createdAt",
      completedat: "completedAt",
      completedAt: "completedAt",
      activity: "updatedAt",
    };

    const RANGE_FIELDS: Record<
      string,
      "dueDate" | "updatedAt" | "createdAt" | "completedAt" | "activity"
    > = {
      duedate: "dueDate",
      dueDate: "dueDate",
      updatedat: "updatedAt",
      updatedAt: "updatedAt",
      completedat: "completedAt",
      completedAt: "completedAt",
      activity: "activity",
    };

    const sortField = SORT_FIELDS[sortByParam] ?? "dueDate";
    const sortDir: "asc" | "desc" = sortDirParam;
    const rangeField = RANGE_FIELDS[rangeByParam] ?? "dueDate";
    const take = Math.min(
      Math.max(Number.isFinite(limitParam) ? limitParam : 100, 1),
      500
    );

    const where: any = { ...tasksWithoutRemovedAssets };

    // ----- Date Range -----
    if (startDate && endDate) {
      const window = {
        gte: startOfDay(new Date(startDate)),
        lte: endOfDay(new Date(endDate)),
      };

      if (rangeField === "activity") {
        where.OR = [
          { updatedAt: window },
          { completedAt: window },
          { createdAt: window },
        ];
      } else {
        where[rangeField] = window;
      }
    }

    // ----- Client Filter -----
    if (clientId) {
      where.AND = [...where.AND, { OR: [{ clientId }, { clientId: null, assignment: { clientId } }] }];
    }

    // ----- Package Filter -----
    if (packageId) {
      where.client = { packageId };
    }

    // ----- Status Filter -----
    if (status) {
      where.status = status;
    }

    // ----- Assigned User Filter -----
    if (assignedToId) {
      where.assignedToId = assignedToId;
    }

    // ⭐⭐⭐ QC SUPERVISOR FILTER (FIXED: merge safely) ⭐⭐⭐
    if (false && qcSupervisorId) {
      const agents = await prisma.user.findMany({
        where: { qcId: qcSupervisorId },
        select: { id: true },
      });

      const agentIds = agents.map((a) => a.id);

      if (agentIds.length === 0) {
        return NextResponse.json([]); // No agents ⇒ no tasks
      }

      const existingAssignedTo = where.assignedToId;

      if (existingAssignedTo) {
        where.AND = [
          ...(where.AND || []),
          { assignedToId: existingAssignedTo },
          { assignedToId: { in: agentIds } },
        ];
        delete where.assignedToId;
      } else {
        where.assignedToId = { in: agentIds };
      }
    }

    // ⭐⭐⭐ QC SUPERVISOR FILTER ⭐⭐⭐
    if (qcSupervisorId) {
      const agents = await prisma.user.findMany({
        where: { qcId: qcSupervisorId },
        select: { id: true },
      });

      const agentIds = agents.map((a) => a.id);

      if (agentIds.length === 0) {
        return NextResponse.json([]); // No agents → no tasks
      }

      const existingAssignedTo = where.assignedToId;

      if (existingAssignedTo) {
        where.AND = [
          ...(where.AND || []),
          { assignedToId: existingAssignedTo },
          { assignedToId: { in: agentIds } },
        ];
        delete where.assignedToId;
      } else {
        where.assignedToId = { in: agentIds };
      }
    }

    // ----- Fetch tasks -----
    const approvalsOnly = searchParams.get("approvalsOnly") === "1";
    const actor = clientId || approvalsOnly ? await getAuthUser() : null;
    const reviewer = permits(actor, APPROVE_PAUSE) || permits(actor, APPROVE_RESUME);
    if (approvalsOnly) {
      if (!actor || !reviewer || (!clientId && actor.role !== "admin")) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      // Include reviewed tasks after the timer resumes, independently of the task page limit.
      const candidates = await prisma.task.findMany({
        where: {
          ...where,
          pauseReasons: { not: [] },
          AND: [...where.AND, { OR: [
            { client: { is: visibleClient } },
            { clientId: null, assignment: { is: { client: { is: visibleClient } } } },
          ] }],
        },
        select: {
          id: true, name: true, status: true, pauseReasons: true,
          client: { select: { name: true } },
          assignment: { select: { client: { select: { name: true } } } },
          assignedTo: { select: { id: true, name: true, role: approvalRole } },
        },
      });
      const rows = approvalRows(candidates, actor);
      return NextResponse.json(searchParams.has("pageSize") ? approvalPage(rows, searchParams) : rows);
    }
    const focusId = clientId && searchParams.get("focusTaskId");
    const select = {
      id: true,
      name: true,
      status: true,
      pauseReasons: true,
      priority: true,
      dueDate: true,
      createdAt: true,
      updatedAt: true,
      notes: true,
      idealDurationMinutes: true,
      actualDurationMinutes: true,
      performanceRating: true,
      completionLink: true,
      completedAt: true,
      qcTotalScore: true,
      qcReview: true,
      taskCompletionJson: true,
      client: { where: visibleClient, select: { id: true, name: true, packageId: true } },
      category: { select: { id: true, name: true } },
      assignedTo: { select: { role: approvalRole, id: true, name: true, email: true } },
    } as const;
    const tasks = await prisma.task.findMany({
      where, select, orderBy: { [sortField]: sortDir }, take,
    });
    // Current breaks need review even if their due dates fall outside this page.
    if (reviewer && searchParams.get("includePaused") === "1" && !status) {
      const scope = { ...where };
      delete scope[rangeField === "activity" ? "OR" : rangeField];
      const candidates = await prisma.task.findMany({
        where: { ...scope, status: { in: ["paused", "in_progress", "overdue"] } },
        select,
      });
      const included = new Set(tasks.map(task => task.id));
      for (const task of candidates) {
        if (!included.has(task.id) && displayTask(task).status === "paused") tasks.push(task);
      }
    }
    if (focusId && !tasks.some(task => task.id === focusId)) {
      const focused = await prisma.task.findFirst({ where: { ...where, id: focusId }, select });
      if (focused) tasks.push(focused);
    }

    return NextResponse.json(tasks.map(row => {
      const { pauseReasons, assignedTo, ...fields } = displayTask(row);
      const { role: _policy, ...assignee } = assignedTo ?? {};
      const task = { ...fields, assignedTo: assignedTo ? assignee : null };
      if (!reviewer) return task;
      const current = Array.isArray(pauseReasons) ? activePause(pauseReasons as TimerRecord[]) : undefined;
      const policy = timerPolicy(assignedTo, current);
      const canReview = !!current && (current.resumeRequest ? policy.resumeApprovalRequired && !current.resumeRequest.approval : policy.approvalRequired && !current.approval) && actor?.id !== assignedTo?.id &&
        actor?.id !== current.pausedBy && actor?.id !== current.resumeRequest?.by &&
        permits(actor, current.resumeRequest ? APPROVE_RESUME : APPROVE_PAUSE);
      return { ...task, pauseReasons, canReview, ...policy };
    }), { headers: { "X-Can-Review": String(reviewer) } });
  } catch (error) {
    console.error("Error fetching tasks:", error);
    return NextResponse.json(
      { error: "Failed to fetch tasks" },
      { status: 500 }
    );
  }
}
