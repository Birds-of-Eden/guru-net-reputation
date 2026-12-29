import { NextResponse } from "next/server";
import type { Prisma, TaskStatus } from "@prisma/client";
import { getAuthUser } from "@/lib/getAuthUser";
import prisma from "@/lib/prisma";
import { visibleClient } from "@/lib/client-status";
import { tasksWithoutRemovedAssets } from "@/lib/template-site-assets";

export async function GET(
  req: Request,
  ctx: { params: Promise<{ agentId: string }> }
) {
  try {
    const user = await getAuthUser();
    if (!user?.id) return NextResponse.json({ error: "Sign in required" }, { status: 401 });

    const { agentId } = await ctx.params;
    if (user.role !== "admin" && agentId !== user.id) {
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }

    const params = new URL(req.url).searchParams;
    const paged = params.has("page");
    const limit = Math.max(1, Math.min(parseInt(params.get("limit") || "", 10) || 100, 500));
    const requestedPage = Math.max(1, parseInt(params.get("page") || "", 10) || 1);
    const allowed: TaskStatus[] = ["completed", "qc_approved"];
    const selected = params.get("status")?.split(",").map((s) => s.trim().toLowerCase());
    const statuses = allowed.filter((status) => selected?.includes(status));
    const query = (params.get("q") ?? params.get("name") ?? "").trim();
    const start = params.get("start");
    const end = params.get("end");
    const range = start && end ? { gte: new Date(start), lt: new Date(end) } : null;
    if (range && !(range.gte < range.lt)) {
      return NextResponse.json({ error: "Invalid date range" }, { status: 400 });
    }

    const where: Prisma.TaskWhereInput = {
      assignedToId: agentId === "all" ? { not: null } : agentId,
      status: { in: statuses.length ? statuses : allowed },
      AND: [
        tasksWithoutRemovedAssets,
        { OR: [{ clientId: null }, { client: { is: visibleClient } }] },
        ...(range ? [{ OR: [
          { completedAt: range },
          { completedAt: null, updatedAt: range },
        ] }] : []),
      ],
    };
    if (query) {
      const match = { contains: query, mode: "insensitive" as const };
      where.OR = [
        { name: match },
        { client: { is: { name: match } } },
        { assignedTo: { is: { name: match } } },
      ];
    }

    const stats = paged ? await prisma.task.aggregate({
      where,
      _count: true,
      _avg: { idealDurationMinutes: true, actualDurationMinutes: true, qcTotalScore: true },
      _sum: { actualDurationMinutes: true },
    }) : null;
    const page = Math.min(requestedPage, Math.max(1, Math.ceil((stats?._count ?? 0) / limit)));
    const legacyDate = params.get("date") === "created" ? "createdAt" : "updatedAt";
    const tasks = await prisma.task.findMany({
      where,
      orderBy: paged
        ? [{ completedAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }, { id: "desc" }]
        : [{ [legacyDate]: "desc" }, { id: "desc" }],
      skip: (page - 1) * limit,
      take: limit,
      select: {
        id: true, name: true, status: true, completedAt: true, updatedAt: true, createdAt: true,
        client: { select: { name: true } },
        assignedTo: { select: { name: true } },
        performanceRating: true, idealDurationMinutes: true, actualDurationMinutes: true,
        qcTotalScore: true,
      },
    });

    const rows = tasks.map(({ client, assignedTo, completedAt, updatedAt, createdAt, ...task }) => ({
      ...task,
      clientName: client?.name ?? "-",
      agentName: assignedTo?.name ?? "-",
      date: paged ? completedAt ?? updatedAt : legacyDate === "createdAt" ? createdAt : updatedAt,
    }));
    return NextResponse.json(stats ? { rows, page, total: stats._count, averages: stats._avg, totals: stats._sum } : rows, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    console.error("Task history error", error);
    return NextResponse.json({ error: "Failed to fetch task history" }, { status: 500 });
  }
}
