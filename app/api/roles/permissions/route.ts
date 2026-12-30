import { roleReadAccess, roleWriteAccess, validPauseLimit } from "@/lib/role-policy";
import { type NextRequest, NextResponse } from "next/server"
import prisma from "@/lib/prisma"
import { requireAccess } from "@/lib/api-guard";

// PUT: Update role permissions
export async function PUT(req: NextRequest) {
  const __access = await requireAccess(roleWriteAccess);
  if (__access instanceof NextResponse) return __access;
  try {
    const { roleId, permissions, pauseLimit, approvalRequired, previous } = await req.json()
    const ids = (value: unknown): value is string[] =>
      Array.isArray(value) && value.every(id => typeof id === "string" && id.length > 0) &&
      new Set(value).size === value.length
    if (typeof roleId !== "string" || !roleId || !ids(permissions) ||
        (approvalRequired !== undefined && typeof approvalRequired !== "boolean") ||
        (pauseLimit !== undefined && !validPauseLimit(pauseLimit)) ||
        (previous !== undefined && (!ids(previous?.permissions) || !validPauseLimit(previous.pauseLimit)))) {
      return NextResponse.json({ error: "Invalid role, permissions or pause limit" }, { status: 400 })
    }

    return await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Role" WHERE id = ${roleId} FOR UPDATE`
      const role = await tx.role.findUnique({
        where: { id: roleId },
        select: { role_field_03: true, role_field_05: true, rolePermissions: { select: { permissionId: true } } },
      })
      if (!role) return NextResponse.json({ error: "Role not found" }, { status: 404 })
      const current = new Set(role.rolePermissions.map(row => row.permissionId))
      if (previous && (previous.pauseLimit !== role.role_field_03 ||
          (previous.approvalRequired !== undefined && previous.approvalRequired !== (role.role_field_05 ?? true)) ||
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
      if ((pauseLimit !== undefined && role.role_field_03 !== pauseLimit) ||
          (approvalRequired !== undefined && approvalRequired !== role.role_field_05))
        await tx.role.update({ where: { id: roleId }, data: { role_field_03: pauseLimit, role_field_05: approvalRequired } })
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
      where: { roleId },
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
