// app/api/tasks/[id]/update-status/route.ts
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { TEMPLATE_ASSET_REMOVED_FIELD } from "@/lib/template-site-assets";
import { TaskStatus } from "@prisma/client";

// Status changes never schedule posting tasks, including requests from older clients.
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: taskId } = await params;

  try {
    const body = await request.json();
    const {
      status,
      actorId,
      notes,
    } = body as {
      status: TaskStatus;
      actorId?: string;
      notes?: string;
    };

    if (!status) {
      return NextResponse.json(
        { message: "status is required" },
        { status: 400 }
      );
    }

    // Validate status enum
    if (!Object.values(TaskStatus).includes(status)) {
      return NextResponse.json(
        { message: "Invalid status value" },
        { status: 400 }
      );
    }

    const result = await prisma.$transaction(async (tx) => {
      // 1) Load current task
      const currentTask = await tx.task.findUnique({
        where: { id: taskId },
        include: {
          category: true,
          templateSiteAsset: true,
          assignment: {
            include: {
              client: true,
            },
          },
        },
      });

      if (!currentTask) {
        throw new Error("TASK_NOT_FOUND");
      }
      if (currentTask.templateSiteAsset?.[TEMPLATE_ASSET_REMOVED_FIELD]) {
        throw new Error("TEMPLATE_ASSET_REMOVED");
      }

      const oldStatus = currentTask.status;

      // Retain the QC flag for the activity log.
      const isQcTask =
        currentTask.category?.name?.toLowerCase().includes("qc") ||
        currentTask.category?.name?.toLowerCase().includes("quality");

      // 2) Update task status
      const updatedTask = await tx.task.update({
        where: { id: taskId },
        data: {
          status,
          notes: notes ? `${currentTask.notes || ""}\n\n${notes}` : currentTask.notes,
        },
        include: {
          category: true,
          templateSiteAsset: true,
          assignment: {
            include: {
              client: true,
            },
          },
        },
      });

      // 3) Activity log
      await tx.activityLog.create({
        data: {
          id: crypto.randomUUID(),
          entityType: "Task",
          entityId: taskId,
          userId: actorId || null,
          action: "update_status",
          details: {
            taskId,
            taskName: currentTask.name,
            oldStatus,
            newStatus: status,
            assignmentId: currentTask.assignmentId,
            clientId: currentTask.clientId,
            clientName: currentTask.assignment?.client?.name,
            isQcTask,
          },
        },
      });

      return {
        task: updatedTask,
        statusChange: {
          from: oldStatus,
          to: status,
        },
        isQcTask,
      };
    });

    return NextResponse.json(
      {
        message: "Task status updated successfully",
        task: result.task,
        statusChange: result.statusChange,
        autoTrigger: {
          isQcTask: result.isQcTask,
          postingTriggered: false,
          postingResult: null,
        },
      },
      { status: 200 }
    );
  } catch (error: any) {
    if (error?.message === "TEMPLATE_ASSET_REMOVED") {
      return NextResponse.json({ message: "This task's site was removed from the template." }, { status: 409 });
    }
    if (error?.message === "TASK_NOT_FOUND") {
      return NextResponse.json(
        { message: "Task not found" },
        { status: 404 }
      );
    }
    console.error("Update status error:", error);
    return NextResponse.json(
      {
        message: "Failed to update task status",
        error: error.message,
      },
      { status: 500 }
    );
  }
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: taskId } = await params;

  try {
    const task = await prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, name: true, status: true, category: { select: { name: true } } },
    });

    if (!task) {
      return NextResponse.json(
        { message: "Task not found" },
        { status: 404 }
      );
    }

    const isQcTask =
      task.category?.name?.toLowerCase().includes("qc") ||
      task.category?.name?.toLowerCase().includes("quality");

    return NextResponse.json({
      task: {
        id: task.id,
        name: task.name,
        status: task.status,
        categoryName: task.category?.name,
      },
      isQcTask,
      autoTriggers: {
        postingPreview: null,
      },
    });
  } catch (error: any) {
    console.error("Get status error:", error);
    return NextResponse.json(
      {
        message: "Failed to get task status",
        error: error.message,
      },
      { status: 500 }
    );
  }
}
