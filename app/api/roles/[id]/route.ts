import { roleReadAccess, roleWriteAccess } from "@/lib/role-policy";
// app/api/roles/[id]/route.ts

import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireAccess } from "@/lib/api-guard";

// GET: Get a single role by ID
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const access = await requireAccess(roleReadAccess);
  if (access instanceof NextResponse) return access;
  try {
    const { id } = await params;
    const role = await prisma.role.findUnique({
      where: { id },
      include: {
        rolePermissions: {
          include: { permission: true },
        },
      },
    });

    if (!role) {
      return NextResponse.json(
        { success: false, error: "Role not found" },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true, data: role });
  } catch (error) {
    console.error("Error fetching role:", error);
    return NextResponse.json(
      { success: false, error: "Failed to fetch role" },
      { status: 500 }
    );
  }
}

// PUT: Update an existing role
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const __access = await requireAccess(roleWriteAccess);
  if (__access instanceof NextResponse) return __access;
  try {
    const { name, description } = await req.json();

    const { id } = await params;
    const current = await prisma.role.findUnique({ where: { id } });
    if (typeof name !== "string" || !name.trim() ||
        (name !== current?.name && (current?.name === "admin" || name.trim().toLowerCase() === "admin")))
      return NextResponse.json({ error: "Invalid or reserved role name." }, { status: 400 });
    const updatedRole = await prisma.role.update({
      where: { id },
      data: { name: name.trim(), description },
    });

    return NextResponse.json({ success: true, data: updatedRole });
  } catch (error) {
    console.error("Error updating role:", error);
    return NextResponse.json(
      { success: false, error: "Failed to update role" },
      { status: 500 }
    );
  }
}

// DELETE: Delete a role by ID
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const __access = await requireAccess(roleWriteAccess);
  if (__access instanceof NextResponse) return __access;
  try {
    const { id } = await params;
    const role = await prisma.role.findUnique({ where: { id }, include: { _count: { select: { users: true } } } });
    if (!role || role.name === "admin" || role._count.users)
      return NextResponse.json({ error: "Only unused non-admin roles can be deleted." }, { status: 409 });
    await prisma.$transaction(async tx => {
      await tx.rolePermission.deleteMany({ where: { roleId: id } });
      await tx.role.delete({ where: { id } });
    });

    return NextResponse.json({
      success: true,
      message: "Role deleted successfully",
    });
  } catch (error) {
    console.error("Error deleting role:", error);
    return NextResponse.json(
      { success: false, error: "Failed to delete role" },
      { status: 500 }
    );
  }
}
