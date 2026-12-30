import { PrismaClient } from "@prisma/client";
import { MANAGE_ROLES, policyPermissions } from "../lib/role-policy";

// Install defaults only on first creation. Re-running must respect later revocations.
export async function installRolePolicy(db: PrismaClient) {
  await db.$transaction(async tx => {
    // Initialize new agents once. A later blank limit means unlimited.
    await tx.role.updateMany({
      where: { name: "agent", role_field_05: null, role_field_03: null },
      data: { role_field_03: 5 },
    });
    // Leave explicit role settings intact when re-running the installer.
    await tx.role.updateMany({
      where: { name: "agent", role_field_05: null },
      data: { role_field_05: false },
    });
    const roles = await tx.role.findMany({ select: { id: true, name: true } });
    for (const permission of policyPermissions) {
      const created = await tx.permission.createMany({ data: [permission], skipDuplicates: true });
      if (!created.count) {
        await tx.permission.findUniqueOrThrow({ where: { id: permission.id } });
        continue;
      }
      const defaults = roles.filter(role => role.name === "admin" ||
        (permission.id !== MANAGE_ROLES && role.name === "manager"));
      await tx.rolePermission.createMany({
        data: defaults.map(role => ({ roleId: role.id, permissionId: permission.id })),
      });
    }
  });
}

if (require.main === module) {
  const db = new PrismaClient();
  installRolePolicy(db).catch(error => {
    console.error(error);
    process.exitCode = 1;
  }).finally(() => db.$disconnect());
}
