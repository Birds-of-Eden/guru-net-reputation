import { toast } from "sonner";
import type { ScopedMutator } from "swr";

export async function handleDeleteClient(clientId: string, mutate: ScopedMutator): Promise<boolean> {
  try {
    const res = await fetch(`/api/clients?id=${encodeURIComponent(clientId)}`, {
      method: "DELETE",
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || "Failed to delete client");
    }

    toast.success("Client deleted successfully");
    await mutate(key => typeof key === "string" && (key.startsWith("/api/clients") || key.startsWith("/api/dataentryclient")));
    return true; // ✅
  } catch (err: any) {
    toast.error(err?.message || "Failed to delete client");
    return false; // ✅
  }
}
