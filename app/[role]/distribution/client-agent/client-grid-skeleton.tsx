import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export function ClientGridSkeleton() {
  return (
    <div role="status" aria-label="Loading clients" className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 6 }).map((_, index) => (
        <Card
          key={`skeleton-${index}`}
          className="border-2 border-slate-200 bg-linear-to-br from-white to-slate-50/50 rounded-2xl overflow-hidden dark:border-border dark:from-card dark:to-background/50"
        >
          <CardContent className="p-6">
            {/* Identity Skeleton */}
            <div className="flex items-start gap-4 mb-4">
              <Skeleton className="h-16 w-16 rounded-full" />
              <div className="flex-1 min-w-0 space-y-2">
                <Skeleton className="h-5 w-32" />
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-48 max-w-full" />
              </div>
            </div>

            {/* Status & Package Skeleton */}
            <div className="space-y-3 mb-4">
              <Skeleton className="h-6 w-48 max-w-full rounded-full" />
              <div className="flex flex-wrap gap-2">
                <Skeleton className="h-6 w-20 rounded-full" />
                <Skeleton className="h-6 w-24 rounded-full" />
                <Skeleton className="h-6 w-28 rounded-full" />
              </div>
            </div>

            {/* Progress Bars Skeleton */}
            <div className="mb-4 space-y-3">
              <div className="flex items-center justify-between">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-4 w-16" />
              </div>
              <div className="flex flex-wrap gap-1 mb-2">
                <Skeleton className="h-6 w-24 rounded-full" />
                <Skeleton className="h-6 w-24 rounded-full" />
                <Skeleton className="h-6 w-24 rounded-full" />
              </div>
              <Skeleton className="h-2 w-full rounded-full" />
              <Skeleton className="h-3 w-24 ml-auto" />
            </div>

            {/* Buttons Skeleton */}
            <div className="mt-6 flex flex-col sm:flex-row gap-2">
              <Skeleton className="h-11 flex-1 rounded-xl" />
              <Skeleton className="h-11 flex-1 rounded-xl" />
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
