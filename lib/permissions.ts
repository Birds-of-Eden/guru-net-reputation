import { getCachedAuthUser, permissionIdsOf } from "@/lib/auth-cache";
import { permits } from "@/lib/role-policy";

export async function getUserPermissions(userId: string): Promise<string[]> {
  return permissionIdsOf(await getCachedAuthUser(userId));
}

export async function hasPermission(userId: string, requiredPermission: string): Promise<boolean> {
  const user = await getCachedAuthUser(userId);
  return permits({ role: user?.role?.name, permissions: permissionIdsOf(user) }, requiredPermission);
}
