"use client";

import useSWR from "swr";
import { permits } from "@/lib/role-policy";

type Me = { user: { role: string | null; permissions: string[] } | null };

export function usePermissions() {
  const { data, isLoading } = useSWR<Me>("/api/auth/me", async url => {
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load permissions");
    return response.json();
  });
  const actor = data?.user ?? null;
  const hasPermission = (id: string) => permits(actor, id);
  return {
    userPermissions: { permissions: actor?.permissions ?? [], isAdmin: actor?.role === "admin" },
    hasPermission,
    hasAnyPermission: (ids: string[]) => ids.some(hasPermission),
    isLoading,
  };
}
