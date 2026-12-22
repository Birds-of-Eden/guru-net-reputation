// app/[role]/distribution/client-agent/page.tsx

"use client";

import {
  useEffect,
  useRef,
  useMemo,
  useState,
  useDeferredValue,
  useTransition,
  useCallback,
} from "react";
import { DistributionPagination } from "./distribution-pagination";
import useSWR from "swr";
import { useRouter } from "next/navigation";
import { useRoleSegment } from "@/lib/hooks/use-role-segment";

import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Users,
  Building2,
  CheckCircle2,
  Clock,
  Search,
  ArrowRight,
  Package,
  TrendingUp,
  Globe,
  Share2,
  Layers,
  ListChecks,
  FileText,
  Bookmark,
  Target,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ClientGridSkeleton } from "./client-grid-skeleton";
import { getInitialsFromName, nameToColor } from "@/utils/avatar";
import { toast } from "sonner";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";

/** ---------- Types (match /api/tasks/clients) ---------- */
type TaskStats = {
  assetTypes: Record<string, { total: number; completed: number }>;
  isReadyForTaskCreation: boolean;
  totalTasks: number;
  completedTasks: number;

  posting?: {
    categories: Record<string, { total: number; completed: number }>;
    totalPostingTasks: number;
    completedPostingTasks: number;
    isAllPostingCompleted: boolean;
  };
};

type Client = {
  id: string;
  name?: string | null;
  company?: string | null;
  status?: string | null;
  package?: { name?: string } | null;
  avatar?: string | null;
  dueDates: number[];
  actionableTime: number | null;
  postingDue: { time: number; label: string } | null;
  taskStats?: TaskStats;

  amId?: string | null;
  accountManager?: {
    id: string;
    name: string | null;
    email: string | null;
  } | null;

  postingTasksCreated?: boolean;
  existingPostingTasksCount?: number;
  createdAt?: string | Date | null;
  totalTaskCount?: number;
};

type DueDateFilterKey =
  | "all"
  | "today"
  | "next_7"
  | "next_15"
  | "next_30"
  | "last_7";

type TaskCategoryFilterKey =
  | "all"
  | "social_site"
  | "web2_site"
  | "other_asset"
  | "Social Activity"
  | "Blog Posting";

const TASK_CATEGORY_FILTER_OPTIONS: Array<{
  value: TaskCategoryFilterKey;
  label: string;
}> = [
  { value: "all", label: "All Task Categories" },
  { value: "social_site", label: "Social Site" },
  { value: "web2_site", label: "Web2 Site" },
  { value: "other_asset", label: "Other Asset" },
  { value: "Social Activity", label: "Social Activity" },
  { value: "Blog Posting", label: "Blog Posting" },
];

const isVirginClient = (client: Client) => client.totalTaskCount === 0;

const getCreatedTime = (client: Client) => {
  const t = client.createdAt ? new Date(client.createdAt).getTime() : NaN;
  return Number.isFinite(t) ? t : 0;
};

const hasExistingPostingFlow = (client: Client) =>
  client.postingTasksCreated === true ||
  (client.existingPostingTasksCount ?? 0) > 0 ||
  (client.taskStats?.posting?.totalPostingTasks ?? 0) > 0;

export default function ClientUnifiedDashboard() {
  const router = useRouter();
  const roleSegment = useRoleSegment();
  const distributionBasePath = `/${roleSegment}/distribution/client-agent`;
  const [search, setSearch] = useState("");
  const [packageFilter, setPackageFilter] = useState<string>("all");
  const [dueDateFilter, setDueDateFilter] = useState<DueDateFilterKey>("all");
  const [amFilter, setAmFilter] = useState<string>("all");
  const [taskCategoryFilter, setTaskCategoryFilter] =
    useState<TaskCategoryFilterKey>("all");
  // OPTIMIZATION (React useTransition): keep UI responsive while large client lists re-filter.
  const [isFilteringPending, startFilteringTransition] = useTransition();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(12);
  const resultsRef = useRef<HTMLDivElement>(null);

  const fetcher = async (url: string): Promise<{ clients: Client[] }> => {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error("Failed to load clients");
    return res.json();
  };

  const { data, isLoading, error, mutate } = useSWR(
    "/api/tasks/clients?view=distribution",
    fetcher,
    {
      revalidateOnFocus: false,
      dedupingInterval: 30000,
      refreshInterval: 60000,
    },
  );

  const clients = useMemo(() => data?.clients ?? [], [data]);

  useEffect(() => {
    if (error) {
      const msg =
        error instanceof Error ? error.message : "Failed to load clients";
      toast.error(msg);
    }
  }, [error]);

  // Unique package names for the filter dropdown
  const packageOptions = useMemo(() => {
    const s = new Set<string>();
    for (const c of clients) {
      const n = c.package?.name?.trim();
      if (n) s.add(n);
    }
    return Array.from(s).sort((a, b) => a.localeCompare(b));
  }, [clients]);

  const amOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of clients) {
      const id = c.accountManager?.id ?? c.amId ?? null;
      if (!id) continue;
      const label =
        c.accountManager?.name?.trim() || c.accountManager?.email?.trim() || id;
      map.set(id, label);
    }
    return Array.from(map.entries())
      .map(([id, label]) => ({ id, label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [clients]);

  const normalizedSearch = search.trim().toLowerCase();
  // OPTIMIZATION (React useDeferredValue): let React defer filter-heavy work while the user types quickly.
  const deferredSearch = useDeferredValue(normalizedSearch);
  const hasActiveFilters =
    normalizedSearch.length > 0 ||
    packageFilter !== "all" ||
    dueDateFilter !== "all" ||
    amFilter !== "all" ||
    taskCategoryFilter !== "all";
  const isClearDisabled = !hasActiveFilters;

  const dueDateRange = useMemo(() => {
    if (dueDateFilter === "all") return null;

    const now = new Date();
    const startOfToday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      0,
      0,
      0,
      0,
    );
    const endOfToday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      23,
      59,
      59,
      999,
    );

    const addDays = (d: Date, days: number) => {
      const x = new Date(d);
      x.setDate(x.getDate() + days);
      return x;
    };

    switch (dueDateFilter) {
      case "today":
        return { start: startOfToday, end: endOfToday };
      case "next_7":
        return { start: startOfToday, end: addDays(endOfToday, 7) };
      case "next_15":
        return { start: startOfToday, end: addDays(endOfToday, 15) };
      case "next_30":
        return { start: startOfToday, end: addDays(endOfToday, 30) };
      case "last_7":
        return { start: addDays(startOfToday, -7), end: endOfToday };
      default:
        return null;
    }
  }, [dueDateFilter]);

  const hasTaskInDueDateRange = useCallback(
    (client: Client) => {
      if (!dueDateRange) return true;
      const start = dueDateRange.start.getTime();
      const end = dueDateRange.end.getTime();
      return client.dueDates.some((time) => time >= start && time <= end);
    },
    [dueDateRange],
  );

  const hasTaskInSelectedCategory = useCallback(
    (client: Client) => {
      if (taskCategoryFilter === "all") return true;

      const stats = client.taskStats;
      if (!stats) return false;

      if (
        taskCategoryFilter === "social_site" ||
        taskCategoryFilter === "web2_site" ||
        taskCategoryFilter === "other_asset"
      ) {
        return (stats.assetTypes[taskCategoryFilter]?.total ?? 0) > 0;
      }

      return (stats.posting?.categories?.[taskCategoryFilter]?.total ?? 0) > 0;
    },
    [taskCategoryFilter],
  );

  const postingDueMeta = (client: Client) => {
    const due = client.postingDue;
    if (!due) return null;
    return {
      label: due.label,
      date: new Date(due.time),
      isOverdue: due.time < new Date().setHours(0, 0, 0, 0),
    };
  };

  // OPTIMIZATION (memoized filtering): ensure expensive filtering only reruns when clients/search/filter actually change.
  const filteredClients = useMemo(() => {
    if (!clients?.length) return [];
    return clients.filter((c) => {
      if (amFilter !== "all") {
        const currentAmId = c.accountManager?.id ?? c.amId ?? null;
        if (!currentAmId || currentAmId !== amFilter) return false;
      }

      if (packageFilter !== "all") {
        const p = c.package?.name?.trim() ?? "";
        if (p !== packageFilter) return false;
      }

      if (!hasTaskInDueDateRange(c)) return false;
      if (!hasTaskInSelectedCategory(c)) return false;

      if (!deferredSearch) return true;
      const target = deferredSearch;
      return (
        (c.name ?? "").toLowerCase().includes(target) ||
        (c.company ?? "").toLowerCase().includes(target) ||
        c.id.toLowerCase().includes(target)
      );
    });
  }, [
    clients,
    amFilter,
    packageFilter,
    deferredSearch,
    hasTaskInDueDateRange,
    hasTaskInSelectedCategory,
  ]);

  const sortedFilteredClients = useMemo(() => {
    return filteredClients
      .map((client, index) => ({ client, index }))
      .sort((aEntry, bEntry) => {
        const a = aEntry.client;
        const b = bEntry.client;

        // 1) Brand-new (virgin) clients always on top, newest first
        const aVirgin = isVirginClient(a);
        const bVirgin = isVirginClient(b);
        if (aVirgin !== bVirgin) return aVirgin ? -1 : 1;
        if (aVirgin && bVirgin) {
          const diff = getCreatedTime(b) - getCreatedTime(a);
          return diff !== 0 ? diff : aEntry.index - bEntry.index;
        }

        const aHasPostingFlow = hasExistingPostingFlow(a);
        const bHasPostingFlow = hasExistingPostingFlow(b);

        if (aHasPostingFlow !== bHasPostingFlow) {
          return aHasPostingFlow ? 1 : -1;
        }

        // 2) No posting flow yet: newest first
        if (!aHasPostingFlow && !bHasPostingFlow) {
          const diff = getCreatedTime(b) - getCreatedTime(a);
          return diff !== 0 ? diff : aEntry.index - bEntry.index;
        }

        // 3) Existing posting flow: overdue → today → upcoming by date

        const aTime = a.actionableTime ?? Number.POSITIVE_INFINITY;
        const bTime = b.actionableTime ?? Number.POSITIVE_INFINITY;
        if (aTime !== bTime) return aTime - bTime;

        const aName = (a.name ?? a.company ?? a.id).toLowerCase();
        const bName = (b.name ?? b.company ?? b.id).toLowerCase();
        return aName.localeCompare(bName);
      })
      .map(({ client }) => client);
  }, [filteredClients]);

  const total = sortedFilteredClients.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, totalPages);
  const offset = (currentPage - 1) * pageSize;
  const visibleClients = sortedFilteredClients.slice(offset, offset + pageSize);

  const changePage = (next: number) => {
    setPage(next);
    resultsRef.current?.scrollIntoView({ block: "start" });
    resultsRef.current?.focus({ preventScroll: true });
  };

  const pagination = (
    <DistributionPagination
      current={currentPage}
      pages={totalPages}
      total={total}
      size={pageSize}
      onPage={changePage}
      onSize={(size) => {
        setPageSize(size);
        changePage(1);
      }}
    />
  );

  const handleSearchChange = useCallback((value: string) => {
    setSearch(value);
    setPage(1);
  }, []);

  const handlePackageChange = useCallback(
    (value: string) => {
      startFilteringTransition(() => {
        setPackageFilter(value);
        setPage(1);
      });
    },
    [startFilteringTransition],
  );

  const handleDueDateChange = useCallback(
    (value: string) => {
      startFilteringTransition(() => {
        setDueDateFilter(value as DueDateFilterKey);
        setPage(1);
      });
    },
    [startFilteringTransition],
  );

  const handleAmChange = useCallback(
    (value: string) => {
      startFilteringTransition(() => {
        setAmFilter(value);
        setPage(1);
      });
    },
    [startFilteringTransition],
  );

  const handleTaskCategoryChange = useCallback(
    (value: TaskCategoryFilterKey) => {
      startFilteringTransition(() => {
        setTaskCategoryFilter(value);
        setPage(1);
      });
    },
    [startFilteringTransition],
  );

  const handleClearFilters = useCallback(() => {
    if (!hasActiveFilters) return;
    setSearch("");
    startFilteringTransition(() => {
      setPackageFilter("all");
      setDueDateFilter("all");
      setAmFilter("all");
      setTaskCategoryFilter("all");
      setPage(1);
    });
  }, [hasActiveFilters, startFilteringTransition]);

  /** ---------- Routes ---------- */
  const openDistribution = (clientId: string) => {
    router.push(`${distributionBasePath}/${clientId}`);
  };

  const conditionalRouteAndLabel = (client: Client) => {
    const ready = client.taskStats?.isReadyForTaskCreation === true;
    const already = hasExistingPostingFlow(client);

    if (already) {
      return {
        label: "View Tasks Info",
        icon: <Layers className="h-4 w-4" />,
        go: () => router.push(`${distributionBasePath}/client/${client.id}`),
        klass:
          "bg-linear-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white",
      };
    }
    if (ready) {
      return {
        label: "Create Tasks",
        icon: <Target className="h-4 w-4" />,
        go: () => router.push(`${distributionBasePath}/client/${client.id}`),
        klass:
          "bg-linear-to-r from-emerald-600 to-green-600 hover:from-emerald-700 hover:to-green-700 text-white",
      };
    }
    // not ready → View Tasks Info (same as second component)
    return {
      label: "View Tasks Info",
      icon: <Building2 className="h-4 w-4" />,
      go: () => router.push(`${distributionBasePath}/client/${client.id}`),
      klass:
        "bg-linear-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white",
    };
  };

  /** ---------- UI helpers ---------- */
  const getStatusBadge = (client: Client) => {
    const t = client.taskStats;
    const already = hasExistingPostingFlow(client);

    if (!t || t.totalTasks === 0) {
      return (
        <Badge
          variant="outline"
          className="bg-slate-50 text-slate-600 border-slate-300 dark:bg-muted/40 dark:text-muted-foreground dark:border-border"
        >
          <Clock className="h-3 w-3 mr-1" />
          No Tasks
        </Badge>
      );
    }

    if (already) {
      return (
        <Badge
          variant="outline"
          className="bg-linear-to-r from-blue-50 to-indigo-50 text-indigo-700 border-indigo-300 font-semibold dark:from-blue-950/40 dark:to-indigo-950/40 dark:text-indigo-300 dark:border-indigo-700"
          title={`Posting tasks created: ${
            client.existingPostingTasksCount ?? 0
          }`}
        >
          <CheckCircle2 className="h-3 w-3 mr-1" />
          Already Task is created
        </Badge>
      );
    }

    if (t.isReadyForTaskCreation) {
      return (
        <Badge
          variant="outline"
          className="bg-linear-to-r from-emerald-50 to-green-50 text-emerald-700 border-emerald-300 font-semibold dark:from-emerald-950/40 dark:to-green-950/40 dark:text-emerald-300 dark:border-emerald-700"
        >
          <CheckCircle2 className="h-3 w-3 mr-1" />
          Ready for Task Creation
        </Badge>
      );
    }

    return null;
  };

  const getAssetTypeIcon = (assetType: string) => {
    switch (assetType) {
      case "social_site":
        return <Share2 className="h-3 w-3" />;
      case "web2_site":
        return <Globe className="h-3 w-3" />;
      case "other_asset":
        return <Layers className="h-3 w-3" />;
      default:
        return <Package className="h-3 w-3" />;
    }
  };

  const fmtAssetType = (assetType: string) => {
    switch (assetType) {
      case "social_site":
        return "Social Site";
      case "web2_site":
        return "Web2 Site";
      case "other_asset":
        return "Other Asset";
      default:
        return assetType
          .replace("_", " ")
          .replace(/\b\w/g, (l) => l.toUpperCase());
    }
  };

  const getPostingCategoryIcon = (cat: string) => {
    switch (cat) {
      case "Social Activity":
        return <Share2 className="h-3 w-3" />;
      case "Blog Posting":
        return <FileText className="h-3 w-3" />;
      default:
        return <Bookmark className="h-3 w-3" />;
    }
  };

  return (
    <div className="min-h-screen bg-linear-to-br from-indigo-50 via-white to-cyan-50 dark:from-indigo-950/40 dark:via-card dark:to-cyan-950/40">
      <div>
        <Card className="shadow-2xl border-0 bg-linear-to-br from-white via-slate-50/50 to-indigo-50/30 overflow-hidden backdrop-blur-sm dark:from-card dark:via-background/50 dark:to-indigo-950/40">
          <CardHeader className="relative overflow-hidden bg-linear-to-r from-indigo-600 via-purple-600 to-cyan-600 text-white px-8 py-4">
            <div className="absolute inset-0 bg-[radial-gradient(1200px_400px_at_0%_0%,rgba(255,255,255,0.15),transparent_60%)]" />
            <div className="relative flex items-center justify-between gap-4">
              <div className="min-w-0">
                <CardTitle className="text-3xl font-bold mb-2 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-white/20 backdrop-blur-sm flex items-center justify-center dark:bg-card/20">
                    <Users className="h-6 w-6 text-white" />
                  </div>
                  Client's Task Management
                </CardTitle>
              </div>
              <div className="hidden lg:flex items-center">
                <div className="w-20 h-20 rounded-2xl bg-white/10 backdrop-blur-sm ring-1 ring-white/20 shadow-lg flex items-center justify-center dark:bg-card/10">
                  <TrendingUp className="h-10 w-10 text-white" />
                </div>
              </div>
            </div>
          </CardHeader>

          <CardContent className="p-3 sm:p-6 lg:p-8">
            {/* Search + Filters */}
            <div className="mb-8 grid grid-cols-12 gap-3 items-center">
              {/* Search */}
              <div className="relative col-span-12 md:col-span-3">
                <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-slate-400 dark:text-muted-foreground" />
                <Input
                  placeholder="Search clients by name, company, or ID..."
                  value={search}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  className="pl-12 h-12 rounded-xl border-slate-300 bg-white shadow-sm text-base w-full dark:border-border dark:bg-card"
                />
              </div>

              {/* Package filter (2 cols) */}
              <div className="relative col-span-12 md:col-span-2">
                {/* Floating label */}
                <span className="absolute -top-2 left-3 px-2 text-[11px] font-semibold tracking-wide text-indigo-600 bg-white rounded-full shadow-sm ring-1 ring-indigo-100 dark:text-indigo-400 dark:bg-card">
                  Package
                </span>
                {/* Icon */}
                <Package className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-indigo-500 pointer-events-none" />

                <Select
                  value={packageFilter}
                  onValueChange={handlePackageChange}
                >
                  <SelectTrigger
                    className="h-12 pl-10 rounded-xl bg-white/90 shadow-sm border-0 ring-1 ring-slate-300 hover:ring-indigo-300 focus:ring-2 focus:ring-indigo-400 transition w-full dark:bg-card/90 dark:ring-border"
                    aria-busy={isFilteringPending}
                  >
                    <SelectValue placeholder="Filter by package" />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl border-slate-200 shadow-xl dark:border-border">
                    <SelectItem value="all">All Packages</SelectItem>
                    {packageOptions.map((p) => (
                      <SelectItem key={p} value={p}>
                        {p}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Due date filter (2 cols) */}
              <div className="relative col-span-12 md:col-span-2">
                <span className="absolute -top-2 left-3 px-2 text-[11px] font-semibold tracking-wide text-indigo-600 bg-white rounded-full shadow-sm ring-1 ring-indigo-100 dark:text-indigo-400 dark:bg-card">
                  Due Date
                </span>
                <Clock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-indigo-500 pointer-events-none" />

                <Select
                  value={dueDateFilter}
                  onValueChange={handleDueDateChange}
                >
                  <SelectTrigger
                    className="h-12 pl-10 rounded-xl bg-white/90 shadow-sm border-0 ring-1 ring-slate-300 hover:ring-indigo-300 focus:ring-2 focus:ring-indigo-400 transition w-full dark:bg-card/90 dark:ring-border"
                    aria-busy={isFilteringPending}
                  >
                    <SelectValue placeholder="Filter by due date" />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl border-slate-200 shadow-xl dark:border-border">
                    <SelectItem value="all">All</SelectItem>
                    <SelectItem value="today">Today</SelectItem>
                    <SelectItem value="next_7">Next 7 Days</SelectItem>
                    <SelectItem value="next_15">Next 15 Days</SelectItem>
                    <SelectItem value="next_30">Next 30 Days</SelectItem>
                    <SelectItem value="last_7">Last 7 Days</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* AM filter (2 cols) */}
              <div className="relative col-span-12 md:col-span-2">
                <span className="absolute -top-2 left-3 px-2 text-[11px] font-semibold tracking-wide text-indigo-600 bg-white rounded-full shadow-sm ring-1 ring-indigo-100 dark:text-indigo-400 dark:bg-card">
                  AM
                </span>
                <Users className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-indigo-500 pointer-events-none" />

                <Select value={amFilter} onValueChange={handleAmChange}>
                  <SelectTrigger
                    className="h-12 pl-10 rounded-xl bg-white/90 shadow-sm border-0 ring-1 ring-slate-300 hover:ring-indigo-300 focus:ring-2 focus:ring-indigo-400 transition w-full dark:bg-card/90 dark:ring-border"
                    aria-busy={isFilteringPending}
                  >
                    <SelectValue placeholder="Filter by AM" />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl border-slate-200 shadow-xl dark:border-border">
                    <SelectItem value="all">All</SelectItem>
                    {amOptions.map((am) => (
                      <SelectItem key={am.id} value={am.id}>
                        {am.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Task category filter (2 cols) */}
              <div className="relative col-span-12 md:col-span-2">
                <span className="absolute -top-2 left-3 px-2 text-[11px] font-semibold tracking-wide text-indigo-600 bg-white rounded-full shadow-sm ring-1 ring-indigo-100 dark:text-indigo-400 dark:bg-card">
                  Task Category
                </span>
                <Bookmark className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-indigo-500 pointer-events-none" />

                <Select
                  value={taskCategoryFilter}
                  onValueChange={handleTaskCategoryChange}
                >
                  <SelectTrigger
                    className="h-12 pl-10 rounded-xl bg-white/90 shadow-sm border-0 ring-1 ring-slate-300 hover:ring-indigo-300 focus:ring-2 focus:ring-indigo-400 transition w-full dark:bg-card/90 dark:ring-border"
                    aria-busy={isFilteringPending}
                  >
                    <SelectValue placeholder="Filter by task category" />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl border-slate-200 shadow-xl dark:border-border">
                    {TASK_CATEGORY_FILTER_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Clear button (1 col, beside filter) */}
              <div className="col-span-12 md:col-span-1">
                <Button
                  onClick={handleClearFilters}
                  disabled={isClearDisabled}
                  className={cn(
                    "h-10 w-full rounded-xl font-semibold transition shadow-md",
                    isClearDisabled
                      ? "bg-slate-200 text-slate-500 cursor-not-allowed dark:bg-muted dark:text-muted-foreground"
                      : "bg-linear-to-r from-cyan-500 via-sky-500 to-teal-500 text-white hover:opacity-90 hover:shadow-lg",
                  )}
                  title="Clear search and all filters"
                >
                  Clear Filter
                </Button>
              </div>
            </div>

            {/* Client Grid */}
            {error && !data ? (
              <div role="alert" className="space-y-3 py-12 text-center">
                <p>Could not load clients.</p>
                <Button variant="outline" onClick={() => mutate()}>Try again</Button>
              </div>
            ) : isLoading ? (
              <ClientGridSkeleton />
            ) : sortedFilteredClients.length === 0 ? (
              <div className="text-center py-16">
                <Users className="h-16 w-16 mx-auto mb-6 text-slate-400 dark:text-muted-foreground" />
                <h3 className="text-xl font-semibold text-slate-900 mb-2 dark:text-foreground">
                  No clients found
                </h3>
                <p className="text-slate-600 dark:text-muted-foreground">
                  {hasActiveFilters
                    ? "Try adjusting your search or filters"
                    : "No clients available at the moment"}
                </p>
              </div>
            ) : (
              <div ref={resultsRef} tabIndex={-1} className="scroll-mt-20 space-y-5 outline-none">
                {pagination}
                <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
                  {visibleClients.map((client) => {
                    const t = client.taskStats;
                    const postingCreated = client.postingTasksCreated;
                    const conditional = conditionalRouteAndLabel(client);
                    const dueMeta = postingDueMeta(client);

                    return (
                      <Card
                        key={client.id}
                        className="group transition-all duration-300 hover:shadow-xl hover:-translate-y-1 border-2 border-slate-200 hover:border-indigo-300 bg-linear-to-br from-white to-slate-50/50 rounded-2xl overflow-hidden dark:border-border dark:hover:border-indigo-700 dark:from-card dark:to-background/50"
                      >
                        <CardContent className="p-6">
                          {/* Identity */}
                          <div className="flex items-start gap-4 mb-4">
                            <Avatar className="h-16 w-16 ring-4 ring-slate-200 group-hover:ring-indigo-300 transition-all duration-300 shadow-lg dark:ring-border">
                              {client.avatar ? (
                                <AvatarImage
                                  loading="lazy"
                                  decoding="async"
                                  src={client.avatar}
                                  alt={client.name || "Client"}
                                />
                              ) : null}
                              <AvatarFallback
                                className="text-white font-bold text-lg"
                                style={{
                                  backgroundColor: nameToColor(
                                    client.name || client.id,
                                  ),
                                }}
                              >
                                {getInitialsFromName(client.name || client.id)}
                              </AvatarFallback>
                            </Avatar>

                            <div className="flex-1 min-w-0">
                              <h3
                                className="font-bold text-lg text-slate-900 truncate mb-1 dark:text-foreground"
                                title={client.name || "Unnamed Client"}
                              >
                                {client.name || "Unnamed Client"}
                              </h3>
                              <div className="flex items-center gap-2 text-sm text-slate-600 mb-3 dark:text-muted-foreground">
                                <Building2 className="h-4 w-4 shrink-0" />
                                <span className="truncate">
                                  {client.company || "No company"}
                                </span>
                              </div>
                              <div className="text-xs text-slate-500 font-mono truncate dark:text-muted-foreground">
                                ID: {client.id}
                              </div>
                            </div>
                          </div>

                          {/* Status & Package */}
                          <div className="space-y-3 mb-4">
                            {getStatusBadge(client)}

                            <div className="flex flex-wrap gap-2">
                              {client.status && (
                                <Badge
                                  variant="outline"
                                  className={cn(
                                    "text-xs font-medium",
                                    client.status === "active"
                                      ? "bg-green-50 text-green-700 border-green-200 dark:bg-green-950/40 dark:text-green-300 dark:border-green-800"
                                      : client.status === "qc_approved"
                                        ? "bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300 dark:border-teal-800"
                                        : "bg-slate-50 text-slate-600 border-slate-200 dark:bg-muted/40 dark:text-muted-foreground dark:border-border",
                                  )}
                                  title={
                                    client.status === "qc_approved"
                                      ? "QC Approved"
                                      : "Client status"
                                  }
                                >
                                  {client.status === "qc_approved" ? (
                                    <span className="flex items-center gap-1">
                                      <span className="font-bold">10/10</span>
                                      <span>(1-10)</span>
                                    </span>
                                  ) : (
                                    client.status
                                  )}
                                </Badge>
                              )}

                              {client.package?.name && (
                                <Badge
                                  variant="secondary"
                                  className="text-xs bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800"
                                  title="Client package"
                                >
                                  <Package className="h-3 w-3 mr-1" />
                                  {client.package.name}
                                </Badge>
                              )}

                              {typeof client.existingPostingTasksCount ===
                                "number" && (
                                <Badge
                                  variant="outline"
                                  className={cn(
                                    "text-xs",
                                    postingCreated
                                      ? "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800"
                                      : "bg-slate-50 text-slate-600 border-slate-200 dark:bg-muted/40 dark:text-muted-foreground dark:border-border",
                                  )}
                                  title="Posting tasks created count"
                                >
                                  <ListChecks className="h-3 w-3 mr-1" />
                                  {client.existingPostingTasksCount} Posting
                                  Task
                                  {client.existingPostingTasksCount === 1
                                    ? ""
                                    : "s"}
                                </Badge>
                              )}
                            </div>
                          </div>

                          {/* Required Assets */}
                          {t && (
                            <div className="mb-4 space-y-3">
                              <div>
                                <div className="flex items-center justify-between text-sm mb-2">
                                  <span className="text-slate-600 font-medium dark:text-muted-foreground">
                                    Required Assets
                                  </span>
                                  <span className="text-slate-900 font-semibold dark:text-foreground">
                                    {t.completedTasks}/{t.totalTasks}
                                  </span>
                                </div>

                                <div className="flex flex-wrap gap-1 mb-2">
                                  {[
                                    "social_site",
                                    "web2_site",
                                    "other_asset",
                                  ].map((assetType) => {
                                    const stats = t.assetTypes[assetType];
                                    const has = !!stats && stats.total > 0;
                                    const complete =
                                      has && stats.completed === stats.total;

                                    return (
                                      <Badge
                                        key={assetType}
                                        variant="outline"
                                        className={cn(
                                          "text-xs font-medium",
                                          !has
                                            ? "bg-slate-50 text-slate-400 border-slate-200 dark:bg-muted/40 dark:text-muted-foreground dark:border-border"
                                            : complete
                                              ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800"
                                              : "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800",
                                        )}
                                      >
                                        {getAssetTypeIcon(assetType)}
                                        <span className="ml-1">
                                          {fmtAssetType(assetType)}
                                        </span>
                                        {has && (
                                          <span className="ml-1">
                                            ({stats!.completed}/{stats!.total})
                                          </span>
                                        )}
                                      </Badge>
                                    );
                                  })}
                                </div>

                                <div className="w-full bg-slate-200 rounded-full h-2 dark:bg-muted">
                                  <div
                                    className={cn(
                                      "h-2 rounded-full transition-all duration-300",
                                      t.isReadyForTaskCreation
                                        ? "bg-linear-to-r from-emerald-500 to-green-500"
                                        : "bg-linear-to-r from-amber-500 to-orange-500",
                                    )}
                                    style={{
                                      width: `${
                                        t.totalTasks > 0
                                          ? (t.completedTasks / t.totalTasks) *
                                            100
                                          : 0
                                      }%`,
                                    }}
                                  />
                                </div>
                                <div className="text-xs text-slate-500 mt-1 text-right dark:text-muted-foreground">
                                  {t.totalTasks > 0
                                    ? Math.round(
                                        (t.completedTasks / t.totalTasks) * 100,
                                      )
                                    : 0}
                                  % Complete
                                </div>
                              </div>
                            </div>
                          )}

                          {/* Posting Tasks */}
                          {t?.posting && (
                            <div className="mt-5 space-y-3">
                              <div className="flex items-center justify-between text-sm mb-2">
                                <span className="text-slate-600 font-medium dark:text-muted-foreground">
                                  Posting Tasks
                                </span>
                                {dueMeta ? (
                                  <span
                                    className={cn(
                                      "font-medium",
                                      dueMeta.isOverdue
                                        ? "text-red-600 dark:text-red-400"
                                        : "text-slate-600 dark:text-muted-foreground",
                                    )}
                                    title={dueMeta.date.toLocaleString()}
                                  >
                                    {dueMeta.label}{" "}
                                    {dueMeta.date.toLocaleDateString()}
                                  </span>
                                ) : (
                                  <span className="text-slate-600 font-medium dark:text-muted-foreground"></span>
                                )}
                                <span className="text-slate-900 font-semibold dark:text-foreground">
                                  {t.posting.completedPostingTasks}/
                                  {t.posting.totalPostingTasks}
                                </span>
                              </div>

                              <div className="flex flex-wrap gap-1 mb-2">
                                {["Social Activity", "Blog Posting"].map(
                                  (cat) => {
                                    const stats = t.posting!.categories[cat];
                                    const has = !!stats && stats.total > 0;
                                    const complete =
                                      has && stats.completed === stats.total;
                                    return (
                                      <Badge
                                        key={cat}
                                        variant="outline"
                                        className={cn(
                                          "text-xs font-medium",
                                          !has
                                            ? "bg-slate-50 text-slate-400 border-slate-200 dark:bg-muted/40 dark:text-muted-foreground dark:border-border"
                                            : complete
                                              ? "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/40 dark:text-indigo-300 dark:border-indigo-800"
                                              : "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800",
                                        )}
                                      >
                                        {getPostingCategoryIcon(cat)}
                                        <span className="ml-1">{cat}</span>
                                        {has && (
                                          <span className="ml-1">
                                            ({stats!.completed}/{stats!.total})
                                          </span>
                                        )}
                                      </Badge>
                                    );
                                  },
                                )}
                              </div>

                              <div className="w-full bg-slate-200 rounded-full h-2 dark:bg-muted">
                                <div
                                  className={cn(
                                    "h-2 rounded-full transition-all duration-300",
                                    t.posting.isAllPostingCompleted
                                      ? "bg-linear-to-r from-indigo-500 to-blue-500"
                                      : "bg-linear-to-r from-blue-500 to-sky-500",
                                  )}
                                  style={{
                                    width: `${
                                      t.posting.totalPostingTasks > 0
                                        ? (t.posting.completedPostingTasks /
                                            t.posting.totalPostingTasks) *
                                          100
                                        : 0
                                    }%`,
                                  }}
                                />
                              </div>
                              <div className="text-xs text-slate-500 mt-1 text-right dark:text-muted-foreground">
                                {t.posting.totalPostingTasks > 0
                                  ? Math.round(
                                      (t.posting.completedPostingTasks /
                                        t.posting.totalPostingTasks) *
                                        100,
                                    )
                                  : 0}
                                % Complete
                              </div>
                            </div>
                          )}

                          {/* Buttons: 1) Open Distribution, 2) Conditional, 3) View Details */}

                          <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-3">
                            {/* Open Distribution */}
                            <Button
                              variant="outline"
                              onClick={(e) => {
                                e.stopPropagation();
                                openDistribution(client.id);
                              }}
                              className={cn(
                                "h-11 sm:h-12 w-full rounded-xl sm:rounded-2xl border-0 text-white shadow-md",
                                "bg-linear-to-r from-cyan-500 via-sky-500 to-blue-600",
                                "hover:from-cyan-600 hover:via-sky-600 hover:to-blue-700",
                                "hover:shadow-cyan-500/30 hover:scale-[1.02] hover:text-white",
                                "transition-all duration-300",
                              )}
                            >
                              <Users className="h-4 w-4 shrink-0 mr-2" />
                              <span className="truncate">
                                Open Distribution
                              </span>
                            </Button>

                            {/* Conditional Action */}
                            <Button
                              onClick={(e) => {
                                e.stopPropagation();
                                conditional.go();
                              }}
                              className={cn(
                                "h-11 sm:h-12 w-full rounded-xl sm:rounded-2xl border-0 text-white font-semibold shadow-md",
                                "hover:scale-[1.02] transition-all duration-300",
                                conditional.klass,
                              )}
                            >
                              <div className="flex min-w-0 items-center justify-center gap-2">
                                <span className="shrink-0">
                                  {conditional.icon}
                                </span>
                                <span className="truncate">
                                  {conditional.label}
                                </span>
                              </div>
                            </Button>

                            {/* Show Tasks */}
                            <Button
                              onClick={(e) => {
                                e.stopPropagation();
                                router.push(
                                  `${distributionBasePath}/tasks?clientId=${client.id}`,
                                );
                              }}
                              className={cn(
                                "h-11 sm:h-12 w-full rounded-xl sm:rounded-2xl border-0 text-white font-semibold shadow-md",
                                "bg-linear-to-r from-violet-600 via-purple-600 to-fuchsia-600",
                                "hover:from-violet-700 hover:via-purple-700 hover:to-fuchsia-700",
                                "hover:shadow-purple-500/30 hover:scale-[1.02]",
                                "transition-all duration-300",
                                "md:col-span-2",
                              )}
                            >
                              <div className="flex min-w-0 items-center justify-center gap-2">
                                <Building2 className="h-4 w-4 shrink-0" />
                                <span className="truncate">Show Tasks</span>
                              </div>
                            </Button>
                          </div>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
                {totalPages > 1 && pagination}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
