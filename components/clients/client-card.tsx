// components/clients/client-card.tsx
//lint error fixed

"use client";
import { toDisplayImageUrl } from "@/lib/image-url";

import {
  memo,
  useState,
  useMemo,
  useCallback,
  useRef,
  useTransition,
} from "react";
import { useRouter } from "next/navigation";
import { useSWRConfig } from "swr";
import {
  FileText,
  Eye,
  Package,
  ListChecks,
  Trash2,
  ArrowUpCircle,
  Heart,
  Calendar,
  Flame,
} from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { getInitialsFromName, nameToColor } from "@/utils/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
} from "@/components/ui/card";
import { toast } from "sonner";

import type { Client, TaskStatusCounts } from "@/types/client";
import { useUserSession } from "@/lib/hooks/use-user-session";
import { hasPermissionClient } from "@/lib/permissions-client";
import ImpersonateButton from "@/components/users/ImpersonateButton";
import { handleDeleteClient } from "./handleDeleteClient";
import DangerDeleteClientModal from "./DangerDeleteClientModal";
import PackageUpgradeDialog from "@/components/clients/PackageUpgradeDialog";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

interface ClientCardProps {
  client: Client;
  clientUserId?: string | null;
  onViewDetails?: () => void;
  isFavorite?: boolean;
  onToggleFavorite?: (clientId: string) => void;
}

// Track in-flight client dashboard prefetches to avoid duplicate fetches
const clientDashboardWarmups = new Map<string, Promise<any>>();

const ClientCardComponent = function ClientCard({
  client,
  clientUserId,
  onViewDetails,
  isFavorite = false,
  onToggleFavorite,
}: ClientCardProps) {
  const { user, loading: permsLoading } = useUserSession();
  const router = useRouter();
  const { mutate: mutateCache } = useSWRConfig();
  const [, startNavigate] = useTransition();

  const [deleted, setDeleted] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [openDanger, setOpenDanger] = useState(false);
  const [openUpgrade, setOpenUpgrade] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const prefetchedDetailUrlRef = useRef<string | null>(null);

  // ⚡ OPTIMIZED: Memoize utility functions
  const normalizeStatus = useCallback((raw?: string | null) => {
    const s = (raw ?? "")
      .toString()
      .trim()
      .toLowerCase()
      .replace(/[\-\s]+/g, "_");
    if (
      [
        "done",
        "complete",
        "completed",
        "finished",
        "qc_approved",
        "approved",
      ].includes(s)
    )
      return "completed";
    if (
      ["in_progress", "in-progress", "progress", "doing", "working"].includes(s)
    )
      return "in_progress";
    if (["overdue", "late"].includes(s)) return "overdue";
    if (
      [
        "pending",
        "todo",
        "not_started",
        "on_hold",
        "backlog",
      ].includes(s)
    )
      return "pending";
    if (["cancelled", "canceled"].includes(s)) return "cancelled";
    return s || "pending";
  }, []);

  const parseDate = useCallback((v?: string | Date | null) => {
    if (!v) return null;
    const d = new Date(v);
    return isNaN(d.getTime()) ? null : d;
  }, []);

  // ⚡ OPTIMIZED: Memoize task counts from taskSummary
  const taskCounts: TaskStatusCounts = useMemo(() => {
    return (
      client.taskSummary ?? {
        total: 0,
        pending: 0,
        in_progress: 0,
        paused: 0,
        completed: 0,
        overdue: 0,
        cancelled: 0,
      }
    );
  }, [client.taskSummary]);

  const totalTasks =
    taskCounts.total ??
    taskCounts.pending +
      taskCounts.in_progress +
      (taskCounts.paused ?? 0) +
      taskCounts.completed +
      taskCounts.overdue;

  // ⚡ OPTIMIZED: Memoize date formatting
  const formatDate = useCallback(
    (v?: string | Date | null) => {
      const d = parseDate(v);
      return d
        ? d.toLocaleDateString(undefined, {
            year: "numeric",
            month: "short",
            day: "numeric",
          })
        : "—";
    },
    [parseDate],
  );

  // ⚡ OPTIMIZED: Memoize role and segment
  const { role, segment } = useMemo(() => {
    const roleRaw = (user as any)?.role?.name ?? (user as any)?.role;
    const role =
      typeof roleRaw === "string" ? roleRaw.toLowerCase() : undefined;
    const segment = role && /^[a-z0-9_-]+$/.test(role) ? role : "admin";
    return { role, segment };
  }, [user]);

  // ⚡ OPTIMIZED: Memoize detail URL for prefetching
  const detailUrl = useMemo(() => {
    if (segment === "data_entry") {
      return `/data_entry/clients/${client.id}`;
    }
    return `/${segment}/clients/${client.id}`;
  }, [segment, client.id]);

  const canViewDetails =
    !permsLoading &&
    hasPermissionClient(user?.permissions, "client_card_client_view");

  const prefetchDetails = useCallback(() => {
    if (prefetchedDetailUrlRef.current === detailUrl) return;
    prefetchedDetailUrlRef.current = detailUrl;
    try {
      // useRouter().prefetch may be undefined or sync; guard and ignore errors
      (router as any)?.prefetch?.(detailUrl);
    } catch {
      prefetchedDetailUrlRef.current = null;
    }
  }, [router, detailUrl]);

  const warmClientDashboard = useCallback(() => {
    const key = `/api/clients/${client.id}`;
    if (clientDashboardWarmups.has(key)) return clientDashboardWarmups.get(key);

    const p = fetch(key, { next: { revalidate: 60 } })
      .then((res) => {
        if (!res.ok) throw new Error("failed to preload client");
        return res.json();
      })
      .then((data) => {
        mutateCache(key, data, false);
        return data;
      })
      .catch(() => {
        clientDashboardWarmups.delete(key);
      });

    clientDashboardWarmups.set(key, p);
    return p;
  }, [client.id, mutateCache]);

  const primeDetails = useCallback(() => {
    prefetchDetails();
    warmClientDashboard();
  }, [prefetchDetails, warmClientDashboard]);

  async function handleDelete() {
    setIsDeleting(true);
    const ok = await handleDeleteClient(client.id, mutateCache);
    if (ok) {
      setDeleted(true);
      router.refresh();
      setOpenDanger(false);
    }
    setIsDeleting(false);
  }

  const handleViewDetails = useCallback(
    (event?: { preventDefault?: () => void }) => {
      primeDetails();
      if (onViewDetails) {
        event?.preventDefault?.();
        return onViewDetails();
      }
      startNavigate(() => router.push(detailUrl));
    },
    [onViewDetails, router, detailUrl, primeDetails, startNavigate],
  );

  const handleViewTasks = () => {
    if (segment === "data_entry") {
      router.push(`/data_entry/data_entry/clients/${client.id}/tasks`);
    } else {
      router.push(`/${segment}/clients/${client.id}/tasks`);
    }
  };

  const handleUpgrade = () => setOpenUpgrade(true);
  const isAmCeo = role === "am_ceo";
  const isAmRole = role === "am" || role === "am_ceo";
  const normalizedClientStatus = String(client.status ?? "")
    .trim()
    .toLowerCase();
  const isDraftClient = normalizedClientStatus === "draft";
  const shouldShowDraftAttention = isDraftClient && !isAmRole;
  const canPublishClient =
    shouldShowDraftAttention && ["admin", "manager"].includes(role ?? "");

  const handlePublish = useCallback(async () => {
    if (!canPublishClient || isPublishing) return;

    try {
      setIsPublishing(true);
      const response = await fetch(`/api/clients/${client.id}/publish`, {
        method: "POST",
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data?.message || "Failed to publish client");
      }

      toast.success(
        `Client published. ${Number(data?.createdTasks ?? 0)} task(s) created.`,
      );
      await Promise.all([
        mutateCache(
          (key) => typeof key === "string" && key.startsWith("/api/clients"),
          undefined,
          { revalidate: true },
        ),
        mutateCache(
          (key) =>
            typeof key === "string" && key.startsWith("/api/zisanpackages"),
          undefined,
          { revalidate: true },
        ),
      ]);
      router.refresh();
    } catch (error: any) {
      toast.error(error?.message || "Failed to publish client");
    } finally {
      setIsPublishing(false);
    }
  }, [canPublishClient, client.id, isPublishing, mutateCache, router]);

  // Early returns after all hooks are called
  if (deleted) return null;
  if (!client) {
    return (
      <Card className="p-6 text-center text-gray-500 dark:text-muted-foreground">Invalid client data</Card>
    );
  }

  return (
    <Card
      className={`overflow-hidden rounded-xl border transition-all duration-300 hover:shadow-xl hover:scale-[1.01] bg-white dark:bg-card ${
        shouldShowDraftAttention
          ? "border-amber-300 shadow-amber-200/70 shadow-xl ring-1 ring-amber-200/80 dark:border-amber-700"
          : "border-gray-100 shadow-lg dark:border-border"
      }`}
    >
      {/* Header */}
      <CardHeader
        className={`p-3 sm:p-6 border-b ${
          shouldShowDraftAttention
            ? "border-amber-200 bg-linear-to-r from-amber-50 via-orange-50 to-yellow-50 dark:border-amber-800 dark:from-amber-950/40 dark:via-orange-950/40 dark:to-yellow-950/40"
            : "border-gray-100 bg-linear-to-r from-cyan-50 to-blue-50 dark:border-border dark:from-cyan-950/40 dark:to-blue-950/40"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 sm:gap-4">
            <Avatar className="size-12 shrink-0 border-4 sm:size-16 border-white shadow-md dark:border-border">
              <AvatarImage src={toDisplayImageUrl(client.avatar)} alt={client.name} />
              <AvatarFallback
                className="text-white text-2xl font-bold"
                style={{ backgroundColor: nameToColor(client.name) }}
              >
                {getInitialsFromName(client.name)}
              </AvatarFallback>
            </Avatar>
            <div>
              <h2 className="break-words text-xl font-bold text-gray-800 dark:text-foreground">{client.name}</h2>
              <p className="text-gray-600 text-sm dark:text-muted-foreground">{client.company}</p>
              <p className="text-gray-500 text-xs dark:text-muted-foreground">{client.designation}</p>
            </div>
          </div>

          <div className="flex flex-col items-end gap-2">
            {shouldShowDraftAttention && (
              <Badge className="animate-pulse bg-linear-to-r from-orange-500 to-amber-500 text-white text-sm font-semibold px-3 py-1.5 rounded-full shadow-md">
                <Flame className="h-4 w-4 mr-1.5" />
                Need Attention
              </Badge>
            )}

            {isAmCeo && (
              <TooltipProvider>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      onClick={() => onToggleFavorite?.(client.id)}
                      className={`p-2 rounded-full border transition-all ${
                        isFavorite
                          ? "bg-rose-50 border-rose-200 text-rose-600 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-400"
                          : "bg-white border-gray-200 text-gray-500 hover:text-gray-700 dark:bg-card dark:border-border dark:text-muted-foreground dark:hover:text-foreground"
                      }`}
                    >
                      <Heart
                        className={`h-5 w-5 ${
                          isFavorite ? "fill-current" : ""
                        }`}
                      />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">
                    {isFavorite ? "Remove from Favorites" : "Add to Favorites"}
                  </TooltipContent>
                </Tooltip>
              </TooltipProvider>
            )}

            <Badge
              className={
                client.status === "active"
                  ? "bg-emerald-100 text-emerald-800 text-sm font-medium px-3 py-1.5 rounded-full dark:bg-emerald-900/40 dark:text-emerald-300"
                  : client.status === "inactive"
                    ? "bg-gray-100 text-gray-800 text-sm font-medium px-3 py-1.5 rounded-full dark:bg-muted dark:text-foreground"
                    : "bg-amber-100 text-amber-800 text-sm font-medium px-3 py-1.5 rounded-full dark:bg-amber-900/40 dark:text-amber-300"
              }
            >
              {client.status || "Pending"}
            </Badge>

            <Badge
              variant="outline"
              className="bg-gray-50 text-gray-700 font-medium border-gray-200 px-3 py-1.5 rounded-full dark:bg-muted/40 dark:text-foreground dark:border-border"
            >
              <Package className="h-4 w-4 inline-block mr-1 text-cyan-600 dark:text-cyan-400" />
              {client.package?.name || client.packageId || "No Package"}
            </Badge>
          </div>
        </div>
      </CardHeader>

      {/* Content */}
      <CardContent className="p-2 space-y-5">
        <div className="pl-2">
          <span className="font-medium text-gray-800 dark:text-foreground">Account Manager:</span>{" "}
          <span className="font-bold text-gray-800 dark:text-foreground">
            {client.accountManager?.name}
          </span>
        </div>

        {/* Timeline */}
        <div className="bg-gray-50 p-4 rounded-lg border border-gray-100 shadow-sm dark:bg-muted/40 dark:border-border">
          <div className="flex items-center gap-2 mb-3">
            <Calendar className="h-5 w-5 text-cyan-600 dark:text-cyan-400" />
            <h3 className="font-semibold text-gray-800 dark:text-foreground">Package Timeline</h3>
          </div>

          <div className="grid grid-cols-2 gap-y-2 text-sm">
            <div className="text-gray-600 dark:text-muted-foreground">Start Date:</div>
            <div className="font-medium text-gray-800 dark:text-foreground">
              {formatDate(
                (client as any)?.startDate || (client as any)?.createdAt,
              )}
            </div>

            <div className="text-gray-600 dark:text-muted-foreground">End Date:</div>
            <div className="font-medium text-gray-800 dark:text-foreground">
              {formatDate((client as any)?.dueDate)}
            </div>
          </div>
        </div>

        {/* Progress */}
        <div className="p-2">
          <div className="flex items-center justify-between text-sm mb-2 gap-2">
            <span className="text-gray-700 font-medium whitespace-nowrap dark:text-foreground">
              Overall Progress
            </span>
            <span className="font-bold text-gray-900 whitespace-nowrap dark:text-foreground">
              {client.overallProgress ?? 0}%
            </span>
          </div>
          <div className="w-full bg-gray-200 rounded-full h-2.5 overflow-hidden mb-2 dark:bg-muted">
            <div
              className="h-2.5 bg-linear-to-r from-cyan-500 to-blue-500 rounded-full transition-all"
              style={{ width: `${client.overallProgress ?? 0}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-sm mb-2 gap-2">
            <span className="text-gray-700 font-medium whitespace-nowrap dark:text-foreground">
              This Month Progress
            </span>
            <span className="font-bold text-gray-900 whitespace-nowrap dark:text-foreground">
              {client.monthProgress ?? 0}%
            </span>
          </div>
          <div className="w-full bg-gray-200 rounded-full h-2.5 overflow-hidden dark:bg-muted">
            <div
              className="h-2.5 bg-linear-to-r from-cyan-500 to-blue-500 rounded-full transition-all"
              style={{ width: `${client.monthProgress ?? 0}%` }}
            />
          </div>
        </div>

        {/* Task Summary */}
        <div className="bg-gray-50 p-4 rounded-lg border border-gray-100 shadow-sm dark:bg-muted/40 dark:border-border">
          <div className="flex items-center gap-2 mb-3">
            <FileText className="h-5 w-5 text-cyan-600 dark:text-cyan-400" />
            <h3 className="font-semibold text-gray-800 dark:text-foreground">Task Summary</h3>
          </div>
          {totalTasks > 0 ? (
            <div className="grid grid-cols-2 gap-y-2 text-sm">
              <div className="text-gray-600 dark:text-muted-foreground">Total Tasks:</div>
              <div className="font-medium text-gray-800 dark:text-foreground">{totalTasks}</div>

              <div className="text-gray-600 dark:text-muted-foreground">Completed:</div>
              <div className="font-medium text-emerald-700 dark:text-emerald-300">
                {taskCounts.completed}
              </div>

              <div className="text-gray-600 dark:text-muted-foreground">In Progress:</div>
              <div className="font-medium text-blue-700 dark:text-blue-300">
                {taskCounts.in_progress}
              </div>

              <div className="text-gray-600 dark:text-muted-foreground">Paused</div>
              <div className="font-medium text-orange-700 dark:text-orange-300">{taskCounts.paused ?? 0}</div>
              <div className="text-gray-600 dark:text-muted-foreground">Pending:</div>
              <div className="font-medium text-amber-700 dark:text-amber-300">
                {taskCounts.pending}
              </div>

              <div className="text-gray-600 dark:text-muted-foreground">Overdue:</div>
              <div className="font-medium text-red-700 dark:text-red-300">
                {taskCounts.overdue}
              </div>
            </div>
          ) : (
            <p className="text-gray-500 text-sm dark:text-muted-foreground">No tasks assigned</p>
          )}
        </div>
      </CardContent>

      {/* Footer */}
      <CardFooter className="border-t border-gray-100 bg-gray-50 p-6 dark:border-border dark:bg-muted/40">
        <div className="flex flex-wrap gap-3 w-full">
          {canPublishClient && (
            <Button
              onClick={handlePublish}
              disabled={isPublishing}
              className="animate-pulse flex-1 basis-36 bg-linear-to-r from-orange-500 via-orange-600 to-orange-700 text-white shadow-md rounded-lg px-5 py-2.5 transition-all duration-900"
            >
              <Flame className="h-4 w-4 mr-2" />
              {isPublishing ? "Publishing..." : "Publish"}
            </Button>
          )}

          {canViewDetails && (
            <Button
              onClick={handleViewDetails}
              onPointerDown={primeDetails}
              onMouseEnter={prefetchDetails}
              onFocus={prefetchDetails}
              onTouchStart={prefetchDetails}
              className="flex-1 basis-36 bg-linear-to-r from-cyan-500 to-blue-500 text-white shadow-md rounded-lg px-5 py-2.5 transition-all duration-300"
            >
              <Eye className="h-4 w-4 mr-2" /> View Client Details
            </Button>
          )}

          {!permsLoading &&
            hasPermissionClient(
              user?.permissions,
              "client_card_Upgrade_Package",
            ) && (
              <Button
                onClick={handleUpgrade}
                className="flex-1 basis-36 bg-linear-to-r from-emerald-500 to-teal-500 text-white shadow-md rounded-lg px-5 py-2.5 transition-all duration-300"
              >
                <ArrowUpCircle className="h-4 w-4 mr-2" /> Upgrade Package
              </Button>
            )}

          {!permsLoading &&
            (role === "admin" || hasPermissionClient(user?.permissions, "client_card_delete")) && (
              <Button
                onClick={() => setOpenDanger(true)}
                disabled={isDeleting}
                className="flex-1 basis-36 bg-linear-to-r from-rose-500 to-red-500 text-white shadow-md rounded-lg px-5 py-2.5 transition-all duration-300"
              >
                <Trash2 className="h-4 w-4 mr-2" /> Delete
              </Button>
            )}

          {!permsLoading &&
            hasPermissionClient(user?.permissions, "client_card_task_view") && (
              <Button
                onClick={handleViewTasks}
                className="flex-1 basis-36 bg-linear-to-r from-purple-500 to-blue-500 text-white shadow-md rounded-lg px-5 py-2.5 transition-all duration-300"
              >
                <ListChecks className="h-4 w-4 mr-2" /> View Tasks
              </Button>
            )}

          {clientUserId && (
            <ImpersonateButton
              targetUserId={clientUserId}
              targetName={client.name}
              className="flex-1 basis-36 bg-linear-to-r from-gray-900 to-black text-white shadow-lg rounded-lg px-5 py-2.5 transition-all duration-300"
            />
          )}
        </div>
      </CardFooter>

      <DangerDeleteClientModal
        open={openDanger}
        onOpenChange={setOpenDanger}
        clientName={client.name}
        isDeleting={isDeleting}
        onConfirm={handleDelete}
      />

      <PackageUpgradeDialog
        open={openUpgrade}
        onOpenChange={setOpenUpgrade}
        clientId={client.id}
        currentPackageId={client?.package?.id ?? null}
        onUpgraded={() => {
          toast.success("Package upgraded");
          router.refresh();
        }}
      />
    </Card>
  );
};

export const ClientCard = memo(ClientCardComponent);
