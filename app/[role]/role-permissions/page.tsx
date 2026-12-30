import { getAuthUser } from "@/lib/getAuthUser";
import { permits, LEGACY_PAUSE, MANAGE_ROLES, VIEW_ROLES } from "@/lib/role-policy";
import prisma from "@/lib/prisma";
import RoleWorkspace from "./role-workspace";

export default async function RolePermissionPage() {
  const user = await getAuthUser();
  const editable = permits(user, MANAGE_ROLES);
  if (!editable && !permits(user, VIEW_ROLES)) return <p>Access denied</p>;

  const [roles, permissions] = await Promise.all([
    prisma.role.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, description: true, _count: { select: { users: true } } },
    }),
    prisma.permission.findMany({
      where: { id: { not: LEGACY_PAUSE } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, description: true },
    }),
  ]);
  return <RoleWorkspace roles={roles} permissions={permissions} editable={editable} />;
}
