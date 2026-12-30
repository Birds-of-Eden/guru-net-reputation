import { allowRoleApprovalSettings, activePause, relaxPause, timerPolicy, type TimerRecord } from "@/lib/task-pause";
import { LEGACY_PAUSE, roleReadAccess, roleWriteAccess } from "@/lib/role-policy";
import { type NextRequest, NextResponse } from "next/server"
import prisma from "@/lib/prisma"
import { requireAccess } from "@/lib/api-guard";

// PUT: Update role permissions
export async function PUT(req: NextRequest) {
  const __access = await requireAccess(roleWriteAccess);
  if (__access instanceof NextResponse) return __access;
  try {
    const { roleId, permissions, pauseLimit, approvalRequired, resumeApprovalRequired = approvalRequired, previous } = await req.json()
    const ids = (value: unknown): value is string[] =>
      Array.isArray(value) && value.every(id => typeof id === "string" && id.length > 0) &&
      new Set(value).size === value.length
    if (typeof roleId !== "string" || !roleId || !ids(permissions) || permissions.includes(LEGACY_PAUSE) ||
        (resumeApprovalRequired !== undefined && typeof resumeApprovalRequired !== "boolean") ||
        (approvalRequired !== undefined && typeof approvalRequired !== "boolean") ||
        (previous !== undefined && !ids(previous?.permissions))) {
      return NextResponse.json({ error: "Invalid role or permissions" }, { status: 400 })
    }

    if (pauseLimit !== undefined || (!allowRoleApprovalSettings &&
        (approvalRequired !== undefined || resumeApprovalRequired !== undefined))) {
      return NextResponse.json({ error: "Timer settings are read-only. Reload the page." }, { status: 400 })
    }

    return await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Role" WHERE id = ${roleId} FOR UPDATE`
      const role = await tx.role.findUnique({
        where: { id: roleId },
        select: { role_field_04: true, role_field_05: true, rolePermissions: { where: { permissionId: { not: LEGACY_PAUSE } }, select: { permissionId: true } } },
      })
      if (!role) return NextResponse.json({ error: "Role not found" }, { status: 404 })
      const old = timerPolicy({ role })
      const current = new Set(role.rolePermissions.map(row => row.permissionId))
      if (previous && (
          (previous.approvalRequired !== undefined && previous.approvalRequired !== old.approvalRequired) ||
          (previous.resumeApprovalRequired !== undefined && previous.resumeApprovalRequired !== old.resumeApprovalRequired) ||
          previous.permissions.length !== current.size || previous.permissions.some((id: string) => !current.has(id)))) {
        return NextResponse.json({ error: "This role changed. Reload before saving." }, { status: 409 })
      }
      const additions = permissions.filter(id => !current.has(id))
      if (additions.length && await tx.permission.count({ where: { id: { in: additions } } }) !== additions.length)
        return NextResponse.json({ error: "Unknown permission" }, { status: 400 })
      const removed = [...current].filter(id => !permissions.includes(id))
      if (removed.length) await tx.rolePermission.deleteMany({ where: { roleId, permissionId: { in: removed } } })
      if (additions.length) await tx.rolePermission.createMany({
        data: additions.map(permissionId => ({ roleId, permissionId })),
      })
      const pause = approvalRequired ?? old.approvalRequired
      const resume = resumeApprovalRequired ?? old.resumeApprovalRequired
      if (pause !== old.approvalRequired || resume !== old.resumeApprovalRequired) {
        // Serialize with timer writes. Persist exemptions even when enabling a legacy role.
        const rows = await tx.task.findMany({
          where: { assignedTo: { roleId }, status: { in: ["paused", "in_progress", "overdue"] } },
          select: { id: true, pauseReasons: true, updatedAt: true }
        })
        for (const row of rows) {
          if (!Array.isArray(row.pauseReasons)) continue
          const event = activePause(row.pauseReasons as TimerRecord[])
          if (!event) continue
          relaxPause(event, pause && old.approvalRequired, resume && old.resumeApprovalRequired)
          await tx.task.update({ where: { id: row.id, updatedAt: row.updatedAt }, data: { pauseReasons: row.pauseReasons } })
          const prefixes = [
            ...(!event.pauseApprovalRequired ? ["Pause approval needed -"] : []),
            ...(!event.resumeApprovalRequired ? ["Resume approval needed -"] : [])
          ]
          if (prefixes.length) await tx.notification.updateMany({
            where: { taskId: row.id, OR: prefixes.map(startsWith => ({ message: { startsWith } })) },
            data: { message: "Approval no longer required." }
          })
        }
      }
      if (allowRoleApprovalSettings) await tx.role.update({ where: { id: roleId }, data: {
        role_field_05: pause, role_field_04: Number(resume)
      } })
      return NextResponse.json({ success: true })
    })
  } catch (error) {
    return handleError("updating role permissions", error)
  }
}

// GET: Fetch role permissions
export async function GET(req: NextRequest) {
  const access = await requireAccess(roleReadAccess);
  if (access instanceof NextResponse) return access;
  try {
    const { searchParams } = new URL(req.url)
    const roleId = searchParams.get("roleId")

    if (!roleId) {
      return NextResponse.json({ success: false, error: "Role ID is required" }, { status: 400 })
    }

    const rolePermissions = await prisma.rolePermission.findMany({
      where: { roleId, permissionId: { not: LEGACY_PAUSE } },
      select: {
        permissionId: true,
      },
    })

    const permissions = rolePermissions.map((rp) => rp.permissionId)
    return NextResponse.json({ success: true, data: permissions })
  } catch (error) {
    return handleError("fetching role permissions", error)
  }
}

// Helper function
function handleError(action: string, error: unknown) {
  console.error(`Error ${action}:`, error)
  return NextResponse.json(
    {
      success: false,
      error: `Failed ${action}`,

    },
    { status: 500 },
  )
}
