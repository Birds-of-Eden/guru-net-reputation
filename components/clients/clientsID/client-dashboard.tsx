// components/clients/clientsID/client-dashboard.tsx
"use client";
import { toDisplayImageUrl } from "@/lib/image-url";

import { useEffect, useState, useRef, useCallback } from "react";
import dynamic from "next/dynamic";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { MapPin, Building, PencilLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useUserSession } from "@/lib/hooks/use-user-session";
import ClientEditModal from "../client-edit-modal";
import { Client } from "@/types/client";
import ExportClientTxtButton from "@/components/ExportClientTxtButton";
import { RenewPostingTasksButton } from "./renewbutton";
import { Skeleton } from "@/components/ui/skeleton";

const Profile = dynamic(() => import("./profile").then((mod) => mod.Profile), {
  loading: () => <Skeleton className="h-32 w-full" />,
});

const OtherInformation = dynamic(
  () => import("./otherInformation").then((mod) => mod.OtherInformation),
  {
    loading: () => <Skeleton className="h-32 w-full" />,
    ssr: false,
  },
);

const Bio = dynamic(() => import("./bio").then((mod) => mod.Bio), {
  loading: () => <Skeleton className="h-32 w-full" />,
});

const DriveImage = dynamic(
  () => import("./drive-image").then((mod) => mod.DriveImage),
  { loading: () => <Skeleton className="h-32 w-full" /> },
);

const ArticleTopics = dynamic(
  () => import("./articleTopics").then((mod) => mod.ArticleTopics),
  { loading: () => <Skeleton className="h-32 w-full" /> },
);

const SocialProfile = dynamic(
  () => import("./social-profile").then((mod) => mod.SocialProfile),
  { loading: () => <Skeleton className="h-32 w-full" /> },
);

const TemplateManagement = dynamic(
  () => import("./template-management").then((mod) => mod.TemplateManagement),
  { loading: () => <Skeleton className="h-32 w-full" /> },
);

const Tasks = dynamic(() => import("./task").then((mod) => mod.Tasks), {
  loading: () => <Skeleton className="h-32 w-full" />,
});

interface ClientDashboardProps {
  clientData: Client;
  refreshClient?: () => Promise<any> | void;
}

export function ClientDashboard({
  clientData,
  refreshClient,
}: ClientDashboardProps) {
  const [client, setClient] = useState<Client>(clientData);
  const [isHydrated, setIsHydrated] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [activeTab, setActiveTab] = useState("profile");
  const [mountedTabs, setMountedTabs] = useState<Set<string>>(
    () => new Set(["profile"]),
  );
  const [editOpen, setEditOpen] = useState(false);
  const [checkOtherInfoUnsaved, setCheckOtherInfoUnsaved] = useState<(() => boolean) | null>(null);
  const [handleOtherInfoNavigation, setHandleOtherInfoNavigation] = useState<((callback: () => void) => void) | null>(null);
  const { user } = useUserSession();
  const roleName = isHydrated
    ? ((user as any)?.role?.name ?? (user as any)?.role ?? "")
    : "";
  const isClient = String(roleName).toLowerCase() === "client";
  const isAgent = String(roleName).toLowerCase() === "agent";
  const isAdmin = String(roleName).toLowerCase().includes("admin");

  // Keep local state in sync when parent passes refreshed clientData
  useEffect(() => {
    if (clientData) setClient(clientData);
  }, [clientData]);

  useEffect(() => {
    setIsHydrated(true);
  }, []);

  // Basic derived fields (lightweight)
  const packageMonths =
    Number((client as any)?.package?.totalMonths) &&
    Number((client as any)?.package?.totalMonths) > 0
      ? Math.floor(Number((client as any)?.package?.totalMonths))
      : 1;

  const parseUtcDate = (v?: string | Date | null) => {
    if (!v) return null;

    if (typeof v === "string") {
      const m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (m) {
        const y = Number(m[1]);
        const mm = Number(m[2]) - 1;
        const dd = Number(m[3]);
        return new Date(Date.UTC(y, mm, dd));
      }
    }

    const d = new Date(v);
    if (isNaN(d.getTime())) return null;

    return new Date(
      Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
    );
  };

  const getTodayUtc = () => {
    const now = new Date();
    return new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
    );
  };

  const isDueOver = (() => {
    const due = parseUtcDate(client.dueDate);
    if (!due) return false;
    const today = getTodayUtc();
    return due.getTime() < today.getTime();
  })();

  const getInitials = (name: string) => {
    return name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase();
  };

  const getDaysRemaining = () => {
    const dueDate = parseUtcDate(client.dueDate);
    if (!dueDate) return 0;
    const today = getTodayUtc();
    const diffTime = dueDate.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    return Math.max(0, diffDays);
  };

  const getTotalDays = () => {
    const startDate = parseUtcDate(client.startDate);
    const dueDate = parseUtcDate(client.dueDate);
    if (!startDate || !dueDate) return 0;
    const diffTime = dueDate.getTime() - startDate.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    return diffDays;
  };

  // === FIXED: timezone-safe date formatter (uses DB string directly if YYYY-MM-DD) ===
  const formatDateStrict = (v?: string | Date | null) => {
    if (!v) return "-";
    const monthNames = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];

    // If DB stores date-only string like "2025-11-09" (no time), use it as-is (no TZ shift)
    if (typeof v === "string") {
      const m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (m) {
        const y = Number(m[1]);
        const mm = Number(m[2]);
        const dd = Number(m[3]);
        if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
          return `${monthNames[mm - 1]} ${dd}, ${y}`;
        }
      }
    }

    // Fallback: parse and format using UTC components to avoid local offset issues
    const d = new Date(v as any);
    if (isNaN(d.getTime())) return "-";
    const y = d.getUTCFullYear();
    const mIdx = d.getUTCMonth();
    const day = d.getUTCDate();
    return `${monthNames[mIdx]} ${day}, ${y}`;
  };

  // Explicit mapping: start = DB startDate, end = dueDate
  const startDisplay = formatDateStrict(client.startDate);
  const dueDisplay = formatDateStrict(client.dueDate);

  // Derived progress from tasks with normalized statuses (overall)
  const normalizeStatus = (raw?: string | null) => {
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
        "paused",
        "backlog",
      ].includes(s)
    )
      return "pending";
    return s || "pending";
  };

  const totalTasks = client.tasks?.length || 0;
  const completedTasks =
    client.tasks?.filter((t: any) => normalizeStatus(t?.status) === "completed")
      .length || 0;

  const derivedProgress = totalTasks
    ? Math.round((completedTasks / totalTasks) * 100)
    : 0;

  // ---------------------------
  // This Month stats
  // ---------------------------
  const now = new Date();
  const monthStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
  );
  const monthEnd = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)
  ); // exclusive

  // Prefer createdAt; fallback to startDate; then dueDate
  const getBestDate = (task: any): Date | null => {
    return (
      parseUtcDate(task?.createdAt) ||
      parseUtcDate(task?.startDate) ||
      parseUtcDate(task?.dueDate)
    );
  };

  const inThisMonth = (task: any) => {
    const d = getBestDate(task);
    if (!d) return false;
    return d >= monthStart && d < monthEnd;
  };

  // Monthly filtered tasks
  const tasksThisMonth = (client.tasks ?? []).filter(inThisMonth);
  const totalThisMonth = tasksThisMonth.length;

  // helper to keep raw (non-normalized) for approved detection
  const rawStatus = (raw?: string | null) =>
    (raw ?? "")
      .toString()
      .trim()
      .toLowerCase()
      .replace(/[\-\s]+/g, "_");

  // Monthly tallies
  let completedThisMonth = 0;
  let approvedThisMonth = 0;
  let pendingThisMonth = 0;

  for (const t of tasksThisMonth) {
    const sRaw = rawStatus(t?.status);
    const sNorm = normalizeStatus(t?.status);
    const completedAt = parseUtcDate(t?.completedAt);
    const dueDate = parseUtcDate(t?.dueDate);

    // Completed if completedAt is in this month OR status says completed
    const isCompleted =
      (completedAt
        ? completedAt >= monthStart && completedAt < monthEnd
        : false) || sNorm === "completed";

    // Approved if status explicitly qc_approved/approved
    const isApproved = sRaw === "qc_approved" || sRaw === "approved";

    // Pending if explicitly pending OR not completed/approved but tied to this month (due this month or no explicit dates)
    const isPending =
      sNorm === "pending" ||
      (!isCompleted &&
        !isApproved &&
        (!!dueDate ? dueDate >= monthStart && dueDate < monthEnd : true));

    if (isCompleted) completedThisMonth++;
    if (isApproved) approvedThisMonth++;
    if (isPending) pendingThisMonth++;
  }

  // This month progress = (completed + approved) / totalThisMonth
  const derivedProgressThisMonth = totalThisMonth
    ? Math.round(
        ((completedThisMonth + approvedThisMonth) / totalThisMonth) * 100,
      )
    : 0;

  // Clamp values for display (only minimum, no maximum cap for This Month Progress)
  const displayOverall = Math.min(100, Math.max(0, derivedProgress));
  const displayThisMonth = Math.max(0, derivedProgressThisMonth);

  const reloadClient = async () => {
    try {
      setRefreshing(true);
      const res = await fetch(`/api/clients/${client.id}?view=distribution`, {
        cache: "no-store",
      });
      if (res.ok) {
        const data = await res.json();
        setClient((data as any)?.client ?? (data as any));
      }
    } catch (e) {
      console.error("Failed to reload client", e);
    } finally {
      setRefreshing(false);
    }
  };

  const triggerRefresh = async () => {
    if (refreshClient) {
      await Promise.resolve(refreshClient());
    } else {
      await reloadClient();
    }
  };

  const totalAssets = totalTasks;

  const handleRegisterCheck = useCallback((checkFn: () => boolean, handleNavFn: (callback: () => void) => void) => {
    setCheckOtherInfoUnsaved(() => checkFn);
    setHandleOtherInfoNavigation(() => handleNavFn);
  }, []);

  const handleTabChange = (val: string) => {
    // Check for unsaved changes in Other Information before switching tabs
    if (activeTab === "other-information" && checkOtherInfoUnsaved?.()) {
      handleOtherInfoNavigation?.(() => {
        setActiveTab(val);
        setMountedTabs((prev) => {
          if (prev.has(val)) return prev;
          const next = new Set(prev);
          next.add(val);
          return next;
        });
      });
    } else {
      setActiveTab(val);
      setMountedTabs((prev) => {
        if (prev.has(val)) return prev;
        const next = new Set(prev);
        next.add(val);
        return next;
      });
    }
  };

  return (
    <div>
      {/* Header Bar */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 shadow-sm">
        <div className="px-3 py-5 sm:px-6 sm:py-8">
          <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex min-w-0 items-start gap-3 sm:items-center sm:gap-4">
              <Avatar className="size-12 shrink-0 ring-4 ring-blue-100 sm:size-16 dark:ring-blue-900">
                <AvatarImage
                  src={toDisplayImageUrl(client.avatar)}
                  alt={client.name}
                />
                <AvatarFallback className="bg-linear-to-br from-blue-500 to-purple-600 text-white text-lg font-bold">
                  {getInitials(client.name)}
                </AvatarFallback>
              </Avatar>
              <div>
                <h1 className="wrap-anywhere text-xl font-bold text-slate-900 sm:text-2xl dark:text-slate-100">
                  {client.name}
                </h1>

                {/* Company / Location / Status */}
                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
                  <div className="flex items-center text-slate-600 dark:text-slate-400">
                    <Building className="h-4 w-4 mr-1" />
                    <span className="wrap-anywhere text-sm">{client.company ?? ""}</span>
                  </div>
                  <div className="flex items-center text-slate-600 dark:text-slate-400">
                    <MapPin className="h-4 w-4 mr-1" />
                    <span className="wrap-anywhere text-sm">{client.location ?? ""}</span>
                  </div>
                  <Badge
                    variant={
                      client.status === "active" ? "default" : "secondary"
                    }
                  >
                    {client.status ?? "inactive"}
                  </Badge>
                </div>

                {/* === Added: Package Timeline (start = startDate, end = dueDate) === */}
                <div className="mt-2">
                  <div className="text-xs uppercase tracking-wide text-slate-500 dark:text-slate-400 mb-1">
                    Package Timeline
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge className="bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800">
                      Start: {startDisplay}
                    </Badge>
                    <Badge className="bg-purple-50 text-purple-700 border border-purple-200 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800">
                      End: {dueDisplay}
                    </Badge>
                  </div>
                </div>
                {/* === End Added === */}
              </div>
            </div>

            {/* Statistics (Overall) */}
            <div className="grid grid-cols-3 gap-3 sm:grid-cols-5 xl:shrink-0">
              <div className="text-center">
                <div className="text-2xl font-bold text-blue-600 dark:text-blue-400">
                  {displayOverall}%
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Overall Progress
                </div>
              </div>
              <div className="text-center">
                <div className="text-2xl font-bold text-blue-600 dark:text-blue-400">
                  {displayThisMonth}%
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  This Month Progress
                </div>
              </div>
              <div className="text-center">
                <div className="text-2xl font-bold text-green-600 dark:text-green-400">
                  {totalAssets}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Tasks
                </div>
              </div>
              <div className="text-center">
                <div className="text-2xl font-bold text-purple-600 dark:text-purple-400">
                  {getDaysRemaining()}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Days Left
                </div>
              </div>
              <div className="text-center">
                <div className="text-2xl font-bold text-orange-600 dark:text-orange-400">
                  {getTotalDays()}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Total Days
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="px-3 py-5 sm:px-6 sm:py-8">
        <Tabs
          value={activeTab}
          onValueChange={handleTabChange}
          className="space-y-6"
        >
          <TabsList className="flex h-auto w-full flex-wrap justify-start bg-white dark:bg-slate-800 shadow-sm border border-slate-200 dark:border-slate-700">
            <TabsTrigger
              value="profile"
              className="data-[state=active]:bg-blue-500 data-[state=active]:text-white"
            >
              Profile
            </TabsTrigger>
            <TabsTrigger
              value="other-information"
              className="data-[state=active]:bg-blue-500 data-[state=active]:text-white"
            >
              All Other Information
            </TabsTrigger>
            <TabsTrigger
              value="bio"
              className="data-[state=active]:bg-blue-500 data-[state=active]:text-white"
            >
              Bio
            </TabsTrigger>
            <TabsTrigger
              value="drive-image"
              className="data-[state=active]:bg-blue-500 data-[state=active]:text-white"
            >
              Drive Image
            </TabsTrigger>
            <TabsTrigger
              value="social-profile"
              className="data-[state=active]:bg-blue-500 data-[state=active]:text-white"
            >
              Social Profile
            </TabsTrigger>
            <TabsTrigger
              value="template"
              className="data-[state=active]:bg-blue-500 data-[state=active]:text-white"
            >
              Template
            </TabsTrigger>
            <TabsTrigger
              value="tasks"
              className="data-[state=active]:bg-blue-500 data-[state=active]:text-white"
            >
              Tasks
            </TabsTrigger>
          </TabsList>

          <div className="flex gap-4 items-center justify-end">
            {!isClient && (
              <div>
                <Button
                  variant="outline"
                  onClick={() => setEditOpen(true)}
                  title={
                    isClient
                      ? "Clients cannot edit the profile"
                      : "Edit client profile"
                  }
                  className="gap-2 bg-linear-to-r from-blue-500 to-purple-500 hover:from-blue-600 hover:to-purple-600 dark:from-blue-500 dark:to-purple-500 dark:hover:from-blue-600 dark:hover:to-purple-600 text-white hover:text-white disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <PencilLine className="h-4 w-4" />
                  Edit Profile
                </Button>
              </div>
            )}
            {isAgent && (
              <div>
                <ExportClientTxtButton clientData={client} />
              </div>
            )}
            {isAdmin && isDueOver && (
              <div>
                <RenewPostingTasksButton
                  clientId={client.id}
                  templateId={undefined}
                  packageMonths={packageMonths}
                />
              </div>
            )}
          </div>

          {mountedTabs.has("profile") && (
            <TabsContent value="profile">
              <Profile clientData={client} onRefreshClient={triggerRefresh} />
            </TabsContent>
          )}

          {mountedTabs.has("other-information") && (
            <TabsContent value="other-information">
              <OtherInformation 
                clientData={client} 
                onRefreshClient={triggerRefresh}
                onRegisterCheck={handleRegisterCheck}
              />
            </TabsContent>
          )}

          {mountedTabs.has("bio") && (
            <TabsContent value="bio">
              <Bio clientData={client} />
            </TabsContent>
          )}

          {mountedTabs.has("drive-image") && (
            <TabsContent value="drive-image">
              <DriveImage clientData={client} />
            </TabsContent>
          )}

          {mountedTabs.has("article-topics") && (
            <TabsContent value="article-topics">
              <ArticleTopics
                clientData={client}
                onRefreshClient={triggerRefresh}
              />
            </TabsContent>
          )}

          {mountedTabs.has("social-profile") && (
            <TabsContent value="social-profile">
              <SocialProfile clientData={client} />
            </TabsContent>
          )}

          {mountedTabs.has("template") && (
            <TabsContent value="template">
              <TemplateManagement clientData={client} />
            </TabsContent>
          )}

          {mountedTabs.has("tasks") && (
            <TabsContent value="tasks">
              <Tasks clientData={client} />
            </TabsContent>
          )}
        </Tabs>
        <ClientEditModal
          open={editOpen}
          onOpenChange={setEditOpen}
          clientData={client as any}
          onSaved={triggerRefresh}
        />
      </div>
    </div>
  );
}
