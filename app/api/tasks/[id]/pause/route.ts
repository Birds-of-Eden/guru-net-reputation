import { getAuthUser } from "@/lib/getAuthUser";
import prisma from "@/lib/prisma";
import { tasksWithoutRemovedAssets } from "@/lib/template-site-assets";
import { activePause, canApprovePause, noteLength, type TimerRecord } from "@/lib/task-pause";

const fail = (message: string, status = 409) => Response.json({ message }, { status });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthUser();
  if (!user?.id) return fail("Unauthorized", 401);
  const { id } = await params;
  const body = await request.json().catch(() => null);
  const requestingResume = body?.action === "requestResume";
  const approvingResume = body?.action === "approveResume";
  const approving = body?.action === "approve" || approvingResume;
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  const note = typeof body?.note === "string" ? body.note.trim() : "";
  if (approving) {
    if (!canApprovePause(user.role)) return fail("Forbidden", 403);
    if (noteLength(note) < 250) return fail("Enter at least 250 characters.", 400);
  } else if (!requestingResume && (!reason || reason.length > 500)) return fail("Invalid timer reason", 400);

  return prisma.$transaction(async (tx) => {
    const task = await tx.task.findFirst({
      where: { id, ...tasksWithoutRemovedAssets },
      select: { assignedToId: true, name: true, status: true, updatedAt: true, pauseReasons: true },
    });
    if (!task) return fail("Task not found", 404);
    if (!approving && task.assignedToId !== user.id) return fail("Forbidden", 403);
    const history = (Array.isArray(task.pauseReasons) ? task.pauseReasons : []) as TimerRecord[];
    const pause = activePause(history);
    const timestamp = new Date().toISOString();
    const name = user.name || user.email || user.id;
    const starting = !requestingResume && (reason === "__START__" || reason === "__RESUME__");
    const running = task.status === "in_progress" || task.status === "overdue";
    const paused = task.status === "paused" || (running && !!pause);
    let status: "paused" | "in_progress" = "paused";
    if (approving || requestingResume) {
      if (!paused || !pause || (pause.id ?? pause.timestamp) !== body.pauseId)
        return fail("This pause is no longer active.");
      if (requestingResume) {
        if (!pause.approval) return fail("Waiting for pause approval.");
        if (pause.resumeRequest) return fail("Resume already requested.");
        pause.resumeRequest = { by: user.id, at: timestamp };
      } else {
        if (pause.pausedBy === user.id || pause.resumeRequest?.by === user.id)
          return fail("You cannot approve your own request.", 403);
        const approval = { by: user.id, name, at: timestamp, note };
        if (approvingResume) {
          if (!pause.approval || !pause.resumeRequest || pause.resumeRequest.approval)
            return fail("No pending resume request.");
          pause.resumeRequest.approval = approval;
        } else {
          if (pause.approval) return fail("Pause already approved.");
          pause.approval = approval;
        }
      }
    } else if (starting) {
      if (paused && !pause?.approval) return fail("Waiting for pause approval.");
      if (paused && !pause?.resumeRequest?.approval) return fail("Resume approval required.");
      if (reason === "__RESUME__" && !paused) return fail("This task is no longer paused.");
      if (!paused && !["pending", "reassigned", "overdue", "approved", "in_progress"].includes(task.status))
        return fail("This task cannot be started.");
      if (paused && pause) {
        pause.resumedAt = timestamp;
        pause.durationInSeconds = Math.max(0, Math.floor((Date.parse(timestamp) - Date.parse(pause.timestamp)) / 1000));
      }
      status = "in_progress";
      history.push({ reason: paused ? "__RESUME__" : "__START__", timestamp, pausedBy: user.id, agentName: name });
    } else {
      if (!running || paused) return fail("Task is not running.");
      const automatic = ["__AUTO_PAUSE___OFFLINE", "__AUTO_PAUSE___UNLOAD", "__AUTO_PAUSE___RECOVERY"].includes(reason);
      if (!automatic && !note) return fail("Please enter a pause note.", 400);
      const eventTime = Date.parse(body.timestamp);
      const lastTime = Date.parse(history.at(-1)?.timestamp ?? "");
      if (automatic && eventTime < lastTime - 5000) return fail("Stale pause request.");
      const at = automatic && eventTime >= lastTime && eventTime <= Date.now()
        ? new Date(eventTime).toISOString() : timestamp;
      history.push({ id: crypto.randomUUID(), reason, agentNote: note, timestamp: at, pausedBy: user.id, agentName: name });
    }

    const result = await tx.task.updateMany({
      where: { id, updatedAt: task.updatedAt, status: task.status },
      data: { status, pauseReasons: history },
    });
    if (!result.count) return fail("Task changed. Refresh and try again.");
    await tx.activityLog.create({ data: {
      id: crypto.randomUUID(), entityType: "Task", entityId: id, userId: user.id,
      action: requestingResume ? "task_resume_requested"
        : approvingResume ? "task_resume_approved"
        : approving ? "task_pause_approved" : "task_status_update",
      details: { previousStatus: task.status, newStatus: status, event: history.at(-1)! },
    } });
    if (!approving && !starting) {
      const reviewers = await tx.user.findMany({
        where: { role: { name: { in: ["admin", "manager"] } }, id: { not: user.id } },
        select: { id: true },
      });
      await tx.notification.createMany({ data: reviewers.map(({ id: userId }) => ({
        userId, taskId: id, type: "general" as const,
        message: requestingResume
          ? `Resume approval needed - ${name} wants to resume "${task.name}".`
          : `Pause approval needed - ${name} paused "${task.name}" (${reason})`,
      })) });
    } else if (approving && task.assignedToId) {
      await tx.notification.create({ data: {
        userId: task.assignedToId, taskId: id, type: "general",
        message: approvingResume
          ? `${name} approved your resume request for "${task.name}". You can resume now.`
          : `${name} approved your pause for "${task.name}". Request resume when ready.`,
      } });
    }
    return Response.json({ status, pauseReasons: history });
  });
}
