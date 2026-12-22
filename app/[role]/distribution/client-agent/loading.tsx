import { Skeleton } from "@/components/ui/skeleton";
import { ClientGridSkeleton } from "./client-grid-skeleton";

export default function Loading() {
  return (
    <div className="overflow-hidden rounded-2xl bg-card">
      <Skeleton className="h-28 rounded-none bg-indigo-500/15" />
      <div className="space-y-6 p-3 sm:p-6 lg:p-8">
        <Skeleton className="h-10 rounded-xl" />
        <ClientGridSkeleton />
      </div>
    </div>
  );
}
