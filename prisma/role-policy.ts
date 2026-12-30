import { PrismaClient } from "@prisma/client";
import { MANAGE_ROLES, PAUSE, policyPermissions } from "../lib/role-policy";

// Install defaults only on first creation. Re-running must respect later revocations.
export async function installRolePolicy(db: PrismaClient) {
  await db.$transaction(async tx => {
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
      // Set the initial limit only on first installation. A later blank limit means unlimited.
      if (permission.id === PAUSE) {
        await tx.role.updateMany({
          where: { name: "agent", role_field_03: null },
          data: { role_field_03: 5 },
        });
      }
      const defaults = roles.filter(role => permission.id === PAUSE || role.name === "admin" ||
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
