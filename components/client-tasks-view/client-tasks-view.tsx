// apps/components/client-tasks-view/client-tasks-view.tsx

"use client";

import {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useDeferredValue,
  useRef,
} from "react";
import useSWR from "swr";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import {
  ArrowLeft,
  Clock,
  Play,
  CheckCircle,
  AlertCircle,
  XCircle,
  TrendingUp,
  RefreshCw,
  Activity,
  ShieldCheck,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Client } from "@/types/client";

import TaskList from "@/components/client-tasks-view/TaskList";
import TaskDialogs from "@/components/client-tasks-view/TaskDialogs";
import { BackgroundGradient } from "../ui/background-gradient";
import { lazy, Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";

const ClientDashboard = lazy(() =>
  import("@/components/clients/clientsID/client-dashboard").then((m) => ({
    default: m.ClientDashboard,
  })),
);

const ClientDashboardSkeleton = () => (
  <div className="space-y-4">
    <div className="flex items-center justify-between">
      <Skeleton className="h-6 w-48" />
      <Skeleton className="h-8 w-24 rounded-md" />
    </div>
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {Array.from({ length: 4 }).map((_, i) => (
        <Card key={i} className="border border-muted/40">
          <CardHeader>
            <Skeleton className="h-4 w-24" />
          </CardHeader>
          <CardContent className="space-y-3">
            <Skeleton className="h-6 w-16" />
            <Skeleton className="h-3 w-32" />
          </CardContent>
        </Card>
      ))}
    </div>
    <div className="space-y-2">
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-40 w-full rounded-xl" />
    </div>
  </div>
);

/* =========================
   Types exported for children
========================= */
export interface Task {
  id: string;
  name: string;
  priority: "low" | "medium" | "high" | "urgent";
  status:
    | "pending"
    | "in_progress"
    | "paused"
    | "completed"
    | "overdue"
    | "cancelled"
    | "reassigned"
    | "qc_approved";
  dueDate: string | null;
  idealDurationMinutes: number | null;
  actualDurationMinutes: number | null;
  performanceRating: "Excellent" | "Good" | "Average" | "Lazy" | null;
  completionLink: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  approvalRequired?: boolean;
  resumeApprovalRequired?: boolean;
  pauseReasons?: Array<{
    reason?: string | null;
    timestamp?: string | null;
    durationInSeconds?: number | null;
    pausedBy?: string | null;
    id?: string;
    approval?: { at: string };
    agentNote?: string;
    resumeRequest?: { by: string; at: string; approval?: { at: string } };
  }> | null;

  // ✅ NEW: reassignment notes from agents endpoint
  reassignNotes?: string | null;
  notes?: string | null; // fallback if your DB uses notes field
  
  // Task type from Prisma schema
  taskType?: "customjob" | "regularjob" | null;

  assignment: {
    id: string;
    client: { id: string; name: string; avatar: string | null } | null;
    template: { id: string; name: string } | null;
  } | null;
  templateSiteAsset: {
    id: number;
    name: string;
    type: string;
    url: string | null;
  } | null;
  category: { id: string; name: string } | null;
  assignedTo: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
    image: string | null;
  } | null;
  comments: Array<{
    id: string;
    text: string;
    date: string;
    author: {
      id: string;
      firstName: string;
      lastName: string;
      image: string | null;
    } | null;
  }>;
  qcTotalScore?: number | null;
  qcReview?: {
    timerScore?: number;
    keyword?: number;
    contentQuality?: number;
    image?: number;
    seo?: number;
    grammar?: number;
    humanization?: number;
    total?: number;
    reviewerId?: string | null;
    reviewedAt?: string;
    notes?: string | null;
  } | null;
  email?: string | null;
  username?: string | null;
}
export interface TaskStats {
  total: number;
  pending: number;
  inProgress: number;
  paused: number;
  completed: number;
  overdue: number;
  cancelled: number;
  reassigned: number;
  qc_approved: number;
}
export interface TimerState {
  taskId: string;
  remainingSeconds: number;
  isRunning: boolean;
  totalSeconds: number;
  isGloballyLocked: boolean;
  lockedByAgent?: string;
  startedAt?: number;
  pausedAt?: number;
  ownerId?: string;
  baseSpentSeconds?: number; // task.actualDurationMinutes থেকে আসবে (carry progress)
}
interface GlobalTimerLock {
  isLocked: boolean;
  taskId: string | null;
  agentId: string | null;
  taskName: string | null;
}
interface ClientTasksViewProps {
  clientId: string;
  clientName: string;
  agentId: string;
  onBack: () => void;
  isLockedBySelf?: boolean;
  lockedTaskId?: string | null;
  lockedTaskName?: string | null;
  excludedCategories?: string[];
  focusTaskId?: string | null;
}
interface Agent {
  id: string;
  name: string;
  email: string;
  image: string | null;
  role: string;
}

// ===== Storage keys =====
const API_PAGE_SIZE = 100; // Keep requests within the API's bounded page limit.
const RUN_KEY = "runningTaskTimer"; // only the actively running timer
const PAUSE_KEY = "pausedTaskTimer";
const LOCK_KEY = "globalTimerLock"; // navigation lock
const REFRESH_RECOVERY_KEY = "runningTaskTimerRefreshRecovery";
const TIMER_EVENT_QUEUE_KEY = "taskTimerEventQueue";
const TIMER_RESUME_REASON = "__RESUME__";
const TIMER_START_REASON = "__START__";
const AUTO_PAUSE_REASON = "__AUTO_PAUSE__";
const AUTO_PAUSE_THRESHOLD_MS = 2 * 60 * 1000;

// Exclude these categories from display
const EXCLUDED_CATEGORIES = ["Social Communication"];

type StoredTimer = TimerState & { savedAt?: number; agentId?: string };
type StoredPausedTimers = StoredTimer[];
const pauseStorageKey = (clientId: string) => `${PAUSE_KEY}:${clientId}`;
function readPausedTimers(key: string): StoredPausedTimers {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const value = JSON.parse(raw);
    return Array.isArray(value) ? value : value?.taskId ? [value] : [];
  } catch {
    return [];
  }
}
type QueuedTimerEvent = { taskId: string; reason: string; timestamp: string };

async function fetchAllTaskPages(url: string) {
  const firstUrl = new URL(url, window.location.origin);
  firstUrl.searchParams.set("pageSize", String(API_PAGE_SIZE));
  firstUrl.searchParams.set("page", "1");

  const fetchPage = async (pageUrl: URL) => {
    const response = await fetch(pageUrl.toString(), { cache: "no-store" });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(
        payload?.error || payload?.message || `Failed to fetch tasks (${response.status})`,
      );
    }
    return response.json();
  };

  // Legacy pauses still have in_progress or overdue in storage.
  const filter = firstUrl.searchParams.get("status");
  const timerFilter = filter && ["paused", "in_progress", "overdue"].includes(filter);
  if (timerFilter) firstUrl.searchParams.delete("status");
  const firstPage = await fetchPage(firstUrl);
  const pages = [firstPage];
  for (let page = 2; page <= firstPage.totalPages; page += 1) {
    const pageUrl = new URL(firstUrl);
    pageUrl.searchParams.set("page", String(page));
    pages.push(await fetchPage(pageUrl));
  }

  const seen = new Set<string>();
  const tasks = pages.flatMap((page) => page.tasks ?? []).filter((task: Task) => {
    if (seen.has(task.id)) return false;
    seen.add(task.id);
    return true;
  });
  const visible = timerFilter ? tasks.filter((task: Task) => task.status === filter) : tasks;
  const counts: Record<string, number> = { total: visible.length };
  for (const task of visible) counts[task.status] = (counts[task.status] ?? 0) + 1;
  return { ...firstPage, tasks: visible, counts, total: visible.length };
}

/* =========================
   Utils
========================= */
const formatTimerDisplay = (seconds: number): string => {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hours > 0) {
    return `${hours.toString().padStart(2, "0")}:${minutes
      .toString()
      .padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  }
  return `${minutes.toString().padStart(2, "0")}:${secs
    .toString()
    .padStart(2, "0")}`;
};

type TimerEvent = { type: "resume" | "pause"; ts: number };

const parseTimerTimestamp = (value: unknown) => {
  if (!value) return null;
  const ts = new Date(String(value)).getTime();
  return Number.isFinite(ts) ? ts : null;
};

const buildTimerEvents = (
  task: Task | null | undefined,
  fallbackStartMs?: number,
): TimerEvent[] => {
  const events: TimerEvent[] = [];
  if (task?.pauseReasons && Array.isArray(task.pauseReasons)) {
    for (const entry of task.pauseReasons) {
      const ts = parseTimerTimestamp(entry?.timestamp);
      if (ts == null) continue;
      const reason = typeof entry?.reason === "string" ? entry.reason : "";
      if (reason === TIMER_RESUME_REASON || reason === TIMER_START_REASON) {
        events.push({ type: "resume", ts });
      } else {
        events.push({ type: "pause", ts });
      }
    }
  }

  if (fallbackStartMs && !events.some((e) => e.type === "resume")) {
    events.push({ type: "resume", ts: fallbackStartMs });
  }

  events.sort((a, b) => a.ts - b.ts);

  // ✅ FAILSAFE: if last event is resume and it's absurdly old, treat as not running
  const last = events[events.length - 1];
  if (last?.type === "resume") {
    const ageMs = Date.now() - last.ts;
    const MAX_OPEN_RUN_MS = 12 * 60 * 60 * 1000; // 12h
    if (ageMs > MAX_OPEN_RUN_MS) {
      // drop the last resume so it doesn't count huge elapsed
      events.pop();
    }
  }

  return events;

  return events;
};

const calculateElapsedSeconds = (
  task: Task | null | undefined,
  fallbackStartMs: number | undefined,
  nowMs: number,
) => {
  const events = buildTimerEvents(task, fallbackStartMs);
  let runningFrom: number | null = null;
  let elapsedMs = 0;

  for (const event of events) {
    if (event.type === "resume") {
      if (runningFrom == null) runningFrom = event.ts;
    } else if (runningFrom != null) {
      elapsedMs += event.ts - runningFrom;
      runningFrom = null;
    }
  }

  if (runningFrom != null) {
    elapsedMs += nowMs - runningFrom;
  }

  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return 0;
  return Math.floor(elapsedMs / 1000);
};

const timerStateFromHistory = (
  task: Task,
  agentId: string,
  nowMs = Date.now(),
): TimerState | null => {
  if (!task.idealDurationMinutes || !Array.isArray(task.pauseReasons)) return null;
  const events = buildTimerEvents(task);
  const last = events[events.length - 1];
  if (!last) return null;

  const isRunning = last.type === "resume";
  const totalSeconds = task.idealDurationMinutes * 60;
  const elapsedSeconds = calculateElapsedSeconds(task, undefined, nowMs);
  const currentRunSeconds = isRunning ? Math.max(0, Math.floor((nowMs - last.ts) / 1000)) : 0;
  const baseSpentSeconds = Math.max(0, elapsedSeconds - currentRunSeconds);

  return {
    taskId: task.id,
    remainingSeconds: totalSeconds - elapsedSeconds,
    isRunning,
    totalSeconds,
    isGloballyLocked: isRunning,
    lockedByAgent: agentId,
    startedAt: isRunning ? last.ts : undefined,
    pausedAt: isRunning ? undefined : last.ts,
    baseSpentSeconds,
  };
};

const calculateRemainingSeconds = (
  task: Task | null | undefined,
  timer: TimerState,
  nowMs: number,
) => {
  const totalSeconds =
    timer.totalSeconds || (task?.idealDurationMinutes ?? 0) * 60;

  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return timer.remainingSeconds;
  }

  // ✅ carry progress: DB থেকে actualDurationMinutes
  const baseSpent =
    typeof timer.baseSpentSeconds === "number"
      ? timer.baseSpentSeconds
      : (task?.actualDurationMinutes ?? 0) * 60;

  // ✅ only current run session elapsed (no historical timestamps)
  const sessionElapsed =
    timer.isRunning && timer.startedAt
      ? Math.floor((nowMs - timer.startedAt) / 1000)
      : 0;

  const spent = Math.max(0, baseSpent + sessionElapsed);
  return totalSeconds - spent;
};

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const getOrCreateSessionId = () => {
  if (typeof window === "undefined") return "server";
  try {
    const existing = window.sessionStorage.getItem("taskTimerSessionId");
    if (existing) return existing;
    const generated =
      typeof window.crypto?.randomUUID === "function"
        ? window.crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    window.sessionStorage.setItem("taskTimerSessionId", generated);
    return generated;
  } catch {
    return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }
};

const getStatusBadge = (status: string) => {
  const statusConfig = {
    pending: {
      className:
        "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800/50 dark:text-slate-400 border-slate-300 dark:border-slate-700 dark:hover:bg-muted",
      icon: Clock,
      label: "Pending",
    },
    paused: {
      className: "bg-orange-100 text-orange-800 border-orange-300 dark:bg-orange-950 dark:text-orange-300",
      icon: Clock,
      label: "PAUSED",
    },
    in_progress: {
      className:
        "bg-blue-100 text-blue-800 hover:bg-blue-200 dark:bg-blue-900/30 dark:text-blue-400 border-blue-300 dark:border-blue-800 dark:hover:bg-blue-800/50",
      icon: Play,
      label: "In Progress",
    },
    completed: {
      className:
        "bg-emerald-100 text-emerald-800 hover:bg-emerald-200 dark:bg-emerald-900/30 dark:text-emerald-400 border-emerald-300 dark:border-emerald-800 dark:hover:bg-emerald-800/50",
      icon: CheckCircle,
      label: "Completed",
    },
    qc_approved: {
      className:
        "bg-purple-100 text-purple-800 hover:bg-purple-200 dark:bg-purple-900/30 dark:text-purple-400 border-purple-300 dark:border-purple-800 dark:hover:bg-purple-800/50",
      icon: ShieldCheck,
      label: "QC Approved",
    },
    overdue: {
      className:
        "bg-red-100 text-red-800 hover:bg-red-200 dark:bg-red-900/30 dark:text-red-400 border-red-300 dark:border-red-800 dark:hover:bg-red-800/50",
      icon: AlertCircle,
      label: "Overdue",
    },
    cancelled: {
      className:
        "bg-gray-200 text-gray-800 hover:bg-gray-300 dark:bg-gray-800 dark:text-gray-400 border-gray-300 dark:border-gray-700 dark:hover:bg-accent",
      icon: XCircle,
      label: "Cancelled",
    },
    reassigned: {
      className:
        "bg-amber-100 text-amber-800 hover:bg-amber-200 dark:bg-amber-900/30 dark:text-amber-400 border-amber-300 dark:border-amber-800 dark:hover:bg-amber-800/50",
      icon: TrendingUp,
      label: "Reassigned",
    },
  } as const;

  const config = statusConfig[status as keyof typeof statusConfig];
  if (!config) return <Badge variant="secondary">{status}</Badge>;
  const Icon = config.icon;
  return (
    <Badge className={config.className}>
      <Icon className="w-3 h-3 mr-1" />
      {config.label}
    </Badge>
  );
};

const getPriorityBadge = (priority: string) => {
  const priorityConfig = {
    low: {
      className:
        "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400",
      label: "Low",
    },
    medium: {
      className:
        "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400",
      label: "Medium",
    },
    high: {
      className:
        "bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-400",
      label: "High",
    },
    urgent: {
      className: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400",
      label: "Urgent",
    },
  } as const;

  const config = priorityConfig[priority as keyof typeof priorityConfig];
  if (!config) return <Badge variant="secondary">{priority}</Badge>;
  return <Badge className={config.className}>{config.label}</Badge>;
};

/* =========================
   Main Component
========================= */
export function ClientTasksView({
  clientId,
  clientName,
  agentId,
  onBack,
  isLockedBySelf,
  lockedTaskId,
  lockedTaskName,
  excludedCategories,
  focusTaskId = null,
}: ClientTasksViewProps) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const tasksRef = useRef<Task[]>([]);
  const pinnedTaskRef = useRef<Task | null>(null);
  const lastTimerSaveRef = useRef<number>(0);
  const sessionIdRef = useRef<string>(getOrCreateSessionId());
  const pageExitHandledRef = useRef(false);
  const [page, setPage] = useState(1);
  const pageRef = useRef(1);
  const [visibleCount, setVisibleCount] = useState(0);
  const [pinnedTask, setPinnedTask] = useState<Task | null>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [priorityFilter, setPriorityFilter] = useState<string>("all");
  const deferredSearch = useDeferredValue(searchTerm.trim().toLowerCase());
  const [selectedTasks, setSelectedTasks] = useState<string[]>([]);
  const [timerState, setTimerState] = useState<TimerState | null>(null);
  const [globalTimerLock, setGlobalTimerLock] = useState<GlobalTimerLock>({
    isLocked: false,
    taskId: null,
    agentId: null,
    taskName: null,
  });
  const [stats, setStats] = useState<TaskStats>({
    total: 0,
    pending: 0,
    inProgress: 0,
    paused: 0,
    completed: 0,
    overdue: 0,
    cancelled: 0,
    reassigned: 0,
    qc_approved: 0,
  });
  const [isCompletionConfirmOpen, setIsCompletionConfirmOpen] = useState(false);
  const [taskToComplete, setTaskToComplete] = useState<Task | null>(null);
  const [completionLink, setCompletionLink] = useState("");
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [completionNotes, setCompletionNotes] = useState("");
  const [customJobLinks, setCustomJobLinks] = useState<string[]>([]);
  const [isUpdating, setIsUpdating] = useState(false);
  const [isBulkCompletionOpen, setIsBulkCompletionOpen] = useState(false);
  const [bulkCompletionLink, setBulkCompletionLink] = useState("");
  const [clientData, setClientData] = useState<Client | null>(null);
  const [viewMode, setViewMode] = useState<"grid" | "list">("list");
  const [isStatusModalOpen, setIsStatusModalOpen] = useState(false);
  const [isClientModalOpen, setIsClientModalOpen] = useState(false);
  const [pausedTimer, setPausedTimer] = useState<TimerState | null>(null); // new
  const [pausedTimers, setPausedTimers] = useState<TimerState[]>([]);

  useEffect(() => {
    pinnedTaskRef.current = pinnedTask;
  }, [pinnedTask]);

  useEffect(() => {
    if (taskToComplete) {
      setCompletionNotes(taskToComplete.notes ?? "");
    } else {
      setCompletionNotes("");
    }
  }, [taskToComplete]);

  const getTaskById = useCallback((taskId: string) => {
    const fromList = tasksRef.current.find((t) => t.id === taskId);
    if (fromList) return fromList;
    return pinnedTaskRef.current?.id === taskId ? pinnedTaskRef.current : null;
  }, []);

  const applyStatusDelta = useCallback(
    (prevStatus?: string | null, nextStatus?: string | null) => {
      setStats((prev) => {
        const next = { ...prev };
        const dec = (s?: string | null) => {
          if (!s) return;
          switch (s) {
            case "pending":
              next.pending = Math.max(0, next.pending - 1);
              break;
            case "paused":
              next.paused = Math.max(0, next.paused - 1);
              break;
            case "in_progress":
              next.inProgress = Math.max(0, next.inProgress - 1);
              break;
            case "completed":
              next.completed = Math.max(0, next.completed - 1);
              break;
            case "overdue":
              next.overdue = Math.max(0, next.overdue - 1);
              break;
            case "cancelled":
              next.cancelled = Math.max(0, next.cancelled - 1);
              break;
            case "reassigned":
              next.reassigned = Math.max(0, next.reassigned - 1);
              break;
            case "qc_approved":
              next.qc_approved = Math.max(0, next.qc_approved - 1);
              break;
            default:
              break;
          }
        };
        const inc = (s?: string | null) => {
          if (!s) return;
          switch (s) {
            case "pending":
              next.pending += 1;
              break;
            case "paused":
              next.paused += 1;
              break;
            case "in_progress":
              next.inProgress += 1;
              break;
            case "completed":
              next.completed += 1;
              break;
            case "overdue":
              next.overdue += 1;
              break;
            case "cancelled":
              next.cancelled += 1;
              break;
            case "reassigned":
              next.reassigned += 1;
              break;
            case "qc_approved":
              next.qc_approved += 1;
              break;
            default:
              break;
          }
        };
        dec(prevStatus);
        inc(nextStatus);
        return next;
      });
    },
    [],
  );

  const mergedExcludedCategories = useMemo(
    () =>
      Array.from(
        new Set([...(excludedCategories ?? []), ...EXCLUDED_CATEGORIES]),
      ),
    [excludedCategories],
  );

  const buildQueryString = useCallback(
    (page: number) => {
      const params = new URLSearchParams();
      params.set("agentId", agentId);
      params.set("page", String(page));
      params.set("pageSize", String(API_PAGE_SIZE));
      if (mergedExcludedCategories.length > 0) {
        params.set("excludeCategories", mergedExcludedCategories.join(","));
      }
      if (deferredSearch) params.set("search", deferredSearch);
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (priorityFilter !== "all") params.set("priority", priorityFilter);
      return params.toString();
    },
    [
      agentId,
      deferredSearch,
      mergedExcludedCategories,
      priorityFilter,
      statusFilter,
    ],
  );

  const buildCompletedTasksQuery = useCallback(() => {
    const params = new URLSearchParams();
    params.set("agentId", agentId);
    params.set("status", "completed");
    params.set("pageSize", String(API_PAGE_SIZE));
    if (mergedExcludedCategories.length > 0) {
      params.set("excludeCategories", mergedExcludedCategories.join(","));
    }
    return params.toString();
  }, [agentId, mergedExcludedCategories]);

  const taskKey = agentId
    ? `/api/tasks/client/${clientId}?${buildQueryString(page)}`
    : null;

  // Separate query for completed tasks to get all of them
  const completedTasksKey = agentId
    ? `/api/tasks/client/${clientId}?${buildCompletedTasksQuery()}`
    : null;

  const {
    data: taskResponse,
    error: fetchError,
    isLoading: swrLoading,
    isValidating,
    mutate,
  } = useSWR(
    taskKey,
    fetchAllTaskPages,
    {
      keepPreviousData: true,
      refreshInterval: tasks.some(t => t.status === "paused" && !t.pauseReasons?.at(-1)?.resumeRequest?.approval) ? 15000 : 0,
    },
  );

  const {
    data: completedTasksResponse,
    error: completedTasksError,
    isLoading: isLoadingCompletedTasks,
    mutate: mutateCompletedTasks,
  } = useSWR(completedTasksKey, fetchAllTaskPages);

  const tasksFromServer = useMemo(
    () => (taskResponse?.tasks as Task[]) ?? [],
    [taskResponse],
  );

  const completedTasksFromServer = useMemo(
    () => (completedTasksResponse?.tasks as Task[]) ?? [],
    [completedTasksResponse],
  );

  useEffect(() => {
    tasksRef.current = tasksFromServer;
    setTasks(tasksFromServer);
  }, [tasksFromServer]);

  useEffect(() => {
    pageRef.current = page;
  }, [page]);

  useEffect(() => {
    if (
      typeof taskResponse?.page === "number" &&
      taskResponse.page !== pageRef.current
    ) {
      setPage(taskResponse.page);
    }
  }, [taskResponse?.page]);

  const pinnedTaskId =
    focusTaskId ?? timerState?.taskId ?? pausedTimer?.taskId ?? null;

  useEffect(() => {
    if (!pinnedTaskId) {
      setPinnedTask(null);
      return;
    }

    const inPage = tasksFromServer.find((t) => t.id === pinnedTaskId) ?? null;
    if (inPage) {
      setPinnedTask(inPage);
      return;
    }

    let isActive = true;
    const loadPinnedTask = async () => {
      try {
        const params = new URLSearchParams({ taskId: pinnedTaskId });
        if (agentId) params.set("agentId", agentId);
        const res = await fetch(
          `/api/tasks/client/${clientId}?${params.toString()}`,
          { cache: "no-store" },
        );
        if (!res.ok) return;
        const payload = await res.json();
        const task = payload?.tasks?.[0] ?? null;
        if (isActive) {
          setPinnedTask(task);
        }
      } catch (err) {
        console.error("Failed to load pinned task:", err);
      }
    };

    void loadPinnedTask();
    return () => {
      isActive = false;
    };
  }, [agentId, clientId, pinnedTaskId, tasksFromServer]);

  // Keep ref in sync with local mutations so status deltas use current data
  useEffect(() => {
    tasksRef.current = tasks;
  }, [tasks]);

  const serverCounts = useMemo(
    () => (taskResponse?.counts as any) ?? null,
    [taskResponse],
  );

  useEffect(() => {
    if (!serverCounts) return;
    setStats({
      total: serverCounts.total ?? 0,
      pending: serverCounts.pending ?? 0,
      inProgress: serverCounts.in_progress ?? 0,
      paused: serverCounts.paused ?? 0,
      completed: serverCounts.completed ?? 0,
      overdue: serverCounts.overdue ?? 0,
      cancelled: serverCounts.cancelled ?? 0,
      reassigned: serverCounts.reassigned ?? 0,
      qc_approved: serverCounts.qc_approved ?? 0,
    });
  }, [serverCounts]);

  const totalTasks = taskResponse?.total ?? 0;
  const isInitialLoading = swrLoading && !taskResponse;
  const isRefreshing = isValidating && !isInitialLoading;
  const refreshTasks = useCallback(async () => {
    // Revalidate both the paged list and the completed list so the tabs stay up to date
    await Promise.all([
      mutate(),
      mutateCompletedTasks ? mutateCompletedTasks() : Promise.resolve(),
    ]);
  }, [mutate, mutateCompletedTasks]);

  useEffect(() => {
    setPage(1);
  }, [
    agentId,
    clientId,
    searchTerm,
    priorityFilter,
    statusFilter,
    mergedExcludedCategories,
  ]);

  const loadPausedFromStorage = useCallback(() => {
    try {
      const saved = readPausedTimers(pauseStorageKey(clientId));
      const savedByTask = new Map(saved.map((timer) => [timer.taskId, timer]));
      for (const task of tasksRef.current) {
        if (!["in_progress", "paused"].includes(task.status) || savedByTask.has(task.id)) continue;
        const fromHistory = timerStateFromHistory(task, agentId);
        if (fromHistory && !fromHistory.isRunning) savedByTask.set(task.id, fromHistory);
      }
      const normalizedTimers = [...savedByTask.values()].map((timer) => ({
        ...timer,
        isRunning: false,
        isGloballyLocked: false,
        pausedAt: Number.isFinite(timer.pausedAt) ? timer.pausedAt : timer.savedAt ?? Date.now(),
        totalSeconds: isFiniteNumber(timer.totalSeconds) ? timer.totalSeconds : 0,
        remainingSeconds: isFiniteNumber(timer.remainingSeconds) ? timer.remainingSeconds : 0,
        baseSpentSeconds: isFiniteNumber(timer.baseSpentSeconds)
          ? timer.baseSpentSeconds
          : Math.max(0, (timer.totalSeconds ?? 0) - (timer.remainingSeconds ?? 0)),
      }));
      const mergedSaved = [...savedByTask.values()];
      if (mergedSaved.length) {
        localStorage.setItem(pauseStorageKey(clientId), JSON.stringify(mergedSaved));
      }
      setPausedTimers(normalizedTimers);
      const p = normalizedTimers[normalizedTimers.length - 1];
      if (p) {
        setPausedTimer({
          taskId: p.taskId,
          remainingSeconds: p.remainingSeconds,
          isRunning: false,
          totalSeconds: p.totalSeconds,
          isGloballyLocked: false,
          lockedByAgent: p.lockedByAgent,
          startedAt: p.startedAt,
          pausedAt: p.pausedAt,
          ownerId: p.ownerId,
          baseSpentSeconds: p.baseSpentSeconds,
        });
      } else {
        setPausedTimer(null);
      }
    } catch {
      setPausedTimer(null);
    }
  }, [agentId, clientId]);

  // Normalize and fetch full client data for the modal
  const normalizeClientData = useCallback((apiData: any): Client => {
    const uncategorized = {
      id: "uncategorized",
      name: "Uncategorized",
      description: "",
    } as any;
    return {
      ...apiData,
      companywebsite:
        apiData?.companywebsite && typeof apiData.companywebsite === "string"
          ? apiData.companywebsite
          : "",
      tasks: (apiData?.tasks ?? []).map((t: any) => ({
        ...t,
        categoryId: t?.category?.id ?? t?.categoryId ?? "uncategorized",
        category: t?.category ?? uncategorized,
        name: String(t?.name ?? ""),
        priority: String(t?.priority ?? "medium"),
        status: String(t?.status ?? "pending"),
        taskType: t?.taskType ?? "customjob",
        templateSiteAsset: {
          ...t?.templateSiteAsset,
          type: String(t?.templateSiteAsset?.type ?? ""),
          name: String(t?.templateSiteAsset?.name ?? ""),
          url: String(t?.templateSiteAsset?.url ?? ""),
        },
      })),
    } as Client;
  }, []);

  const fetchClientData = useCallback(async () => {
    try {
      const res = await fetch(`/api/clients/${clientId}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const raw = await res.json();
      const normalized = normalizeClientData(raw);
      setClientData(normalized);
    } catch (e) {
      console.error("Failed to fetch client data:", e);
    }
  }, [clientId, normalizeClientData]);

  useEffect(() => {
    if (isClientModalOpen || isCompletionConfirmOpen) {
      fetchClientData();
    }
  }, [isClientModalOpen, isCompletionConfirmOpen, fetchClientData]);

  const applyLocalTaskPatch = useCallback(
    (taskId: string, updates: Partial<Task>) => {
      setTasks((prev) => {
        const next = prev.map((t) =>
          t.id === taskId ? ({ ...t, ...updates } as Task) : t,
        );
        tasksRef.current = next;
        return next;
      });
      setPinnedTask((prev) =>
        prev && prev.id === taskId ? ({ ...prev, ...updates } as Task) : prev,
      );
    },
    [],
  );

  // ✅ PATCH merge-guard
  const handleUpdateTask = useCallback(
    async (taskId: string, updates: any) => {
      try {
        const response = await fetch(`/api/tasks/agents/${agentId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ taskId, ...updates }),
        });
        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          throw new Error(
            errorData.message || `HTTP error! status: ${response.status}`,
          );
        }
        const updatedTask = await response.json();

        setTasks((prev) => {
          const next = prev.map((t) => {
            if (t.id !== taskId) return t;

            const merged: any = { ...t, ...updatedTask };

            if (updatedTask.templateSiteAsset == null)
              merged.templateSiteAsset = t.templateSiteAsset;
            if (updatedTask.assignment == null)
              merged.assignment = t.assignment;
            if (updatedTask.category == null) merged.category = t.category;
            if (updatedTask.completionLink == null)
              merged.completionLink = t.completionLink;
            if (updatedTask.email == null) merged.email = t.email;
            if (updatedTask.username == null) merged.username = t.username;
            if (updatedTask.reassignNotes == null)
              merged.reassignNotes = t.reassignNotes; // keep old note if patch doesn't return it
            if (updatedTask.notes == null) merged.notes = t.notes;

            return merged as Task;
          });
          tasksRef.current = next;
          return next;
        });
        setPinnedTask((prev) => {
          if (!prev || prev.id !== taskId) return prev;
          const merged: any = { ...prev, ...updatedTask };
          if (updatedTask.templateSiteAsset == null)
            merged.templateSiteAsset = prev.templateSiteAsset;
          if (updatedTask.assignment == null)
            merged.assignment = prev.assignment;
          if (updatedTask.category == null) merged.category = prev.category;
          if (updatedTask.completionLink == null)
            merged.completionLink = prev.completionLink;
          if (updatedTask.email == null) merged.email = prev.email;
          if (updatedTask.username == null) merged.username = prev.username;
          if (updatedTask.reassignNotes == null)
            merged.reassignNotes = prev.reassignNotes;
          if (updatedTask.notes == null) merged.notes = prev.notes;
          return merged as Task;
        });
        // Optimistic stats update if status changed
        const prevStatus =
          tasksRef.current.find((t) => t.id === taskId)?.status ??
          updatedTask?.status;
        if (updatedTask?.status) {
          applyStatusDelta(prevStatus, updatedTask.status);
        }
        return updatedTask;
      } catch (err: any) {
        console.error("Failed to update task:", err);
        throw err;
      }
    },
    [agentId, applyStatusDelta],
  );

  const saveTimerToStorage = useCallback(
    (timer: TimerState | null) => {
      try {
        if (timer === null) {
          localStorage.removeItem(RUN_KEY);

          const unlock: GlobalTimerLock = {
            isLocked: false,
            taskId: null,
            agentId: null,
            taskName: null,
          };
          localStorage.setItem(LOCK_KEY, JSON.stringify(unlock));
          setGlobalTimerLock(unlock);

          localStorage.removeItem("taskTimer");
          localStorage.removeItem("globalTimerLock");
          return;
        }

        const now = Date.now();

        if (timer.isRunning) {
          const runningData: StoredTimer = { ...timer, savedAt: now, agentId };
          localStorage.setItem(RUN_KEY, JSON.stringify(runningData));

          try {
            const key = pauseStorageKey(clientId);
            const remaining = readPausedTimers(key).filter((paused) => paused.taskId !== timer.taskId);
            if (remaining.length) localStorage.setItem(key, JSON.stringify(remaining));
            else localStorage.removeItem(key);
            setPausedTimers(remaining);
          } catch {}

          const lockState: GlobalTimerLock = {
            isLocked: true,
            taskId: timer.taskId,
            agentId,
            taskName: tasks.find((t) => t.id === timer.taskId)?.name || null,
          };
          localStorage.setItem(LOCK_KEY, JSON.stringify(lockState));
          setGlobalTimerLock(lockState);

          localStorage.setItem("taskTimer", JSON.stringify(runningData));
          localStorage.setItem("globalTimerLock", JSON.stringify(lockState));
          return;
        }

        const pausedData: StoredTimer = { ...timer, savedAt: now, agentId };
        const key = pauseStorageKey(clientId);
        const pausedTimers = readPausedTimers(key).filter((paused) => paused.taskId !== timer.taskId);
        pausedTimers.push(pausedData);
        localStorage.setItem(key, JSON.stringify(pausedTimers));
        setPausedTimers(pausedTimers);

        localStorage.removeItem(RUN_KEY);
        const unlock: GlobalTimerLock = {
          isLocked: false,
          taskId: null,
          agentId: null,
          taskName: null,
        };
        localStorage.setItem(LOCK_KEY, JSON.stringify(unlock));
        setGlobalTimerLock(unlock);

        localStorage.setItem("taskTimer", JSON.stringify(pausedData));
        localStorage.setItem("globalTimerLock", JSON.stringify(unlock));
      } catch (e) {
        console.error("Failed to save timer to storage:", e);
      }
    },
    [agentId, clientId, tasks, setGlobalTimerLock],
  );

  const enqueueTimerEvent = useCallback((event: QueuedTimerEvent) => {
    try {
      const raw = localStorage.getItem(TIMER_EVENT_QUEUE_KEY);
      const parsed = raw ? (JSON.parse(raw) as QueuedTimerEvent[]) : [];
      const queue = Array.isArray(parsed) ? parsed : [];
      queue.push(event);
      localStorage.setItem(TIMER_EVENT_QUEUE_KEY, JSON.stringify(queue));
    } catch {}
  }, []);

  const reconcileRejectedPause = useCallback(async (taskId: string, response: Response) => {
    const error = await response.json().catch(() => null);
    toast.error(error?.message || "Automatic pause failed. Refreshing timer.");
    const key = pauseStorageKey(clientId);
    const remaining = readPausedTimers(key).filter(timer => timer.taskId !== taskId);
    localStorage.setItem(key, JSON.stringify(remaining));
    setPausedTimers(remaining);
    const snapshot = JSON.parse(localStorage.getItem("taskTimer") || "null");
    if (snapshot?.taskId === taskId && !snapshot.isRunning) localStorage.removeItem("taskTimer");
    setPausedTimer(previous => previous?.taskId === taskId ? null : previous);
    setTimerState(previous => previous?.taskId === taskId && !previous.isRunning ? null : previous);
    void mutate();
  }, [clientId, mutate]);

  const flushTimerEventQueue = useCallback(async () => {
    try {
      const raw = localStorage.getItem(TIMER_EVENT_QUEUE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as QueuedTimerEvent[];
      if (!Array.isArray(parsed) || parsed.length === 0) return;

      const remaining: QueuedTimerEvent[] = [];
      for (const event of parsed) {
        try {
          const res = await fetch(`/api/tasks/${event.taskId}/pause`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              reason: event.reason,
              timestamp: event.timestamp,
            }),
          });
          if (res.status === 403 || res.status === 409) await reconcileRejectedPause(event.taskId, res);
          else if (!res.ok) throw new Error("Failed to persist timer event");
        } catch {
          remaining.push(event);
        }
      }

      if (remaining.length === 0) {
        localStorage.removeItem(TIMER_EVENT_QUEUE_KEY);
      } else {
        localStorage.setItem(TIMER_EVENT_QUEUE_KEY, JSON.stringify(remaining));
      }
    } catch {}
  }, [reconcileRejectedPause]);

  const logTimerEvent = useCallback(
    async (
      taskId: string,
      reason: string,
      timestampMs?: number,
      options?: { preferBeacon?: boolean },
    ) => {
      const timestamp = new Date(timestampMs ?? Date.now()).toISOString();
      const payload = { reason, timestamp };
      try {
        if (
          options?.preferBeacon &&
          typeof navigator !== "undefined" &&
          typeof navigator.sendBeacon === "function"
        ) {
          const blob = new Blob([JSON.stringify(payload)], {
            type: "application/json",
          });
          const ok = navigator.sendBeacon(`/api/tasks/${taskId}/pause`, blob);
          if (ok) return;
        }

        const res = await fetch(`/api/tasks/${taskId}/pause`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        if (res.status === 403 || res.status === 409) return reconcileRejectedPause(taskId, res);
        if (!res.ok) throw new Error("Failed to log timer event");
        applyLocalTaskPatch(taskId, await res.json());
      } catch (error) {
        enqueueTimerEvent({ taskId, reason, timestamp });
        console.warn("Failed to log timer event:", reason, error);
      }
    },
    [enqueueTimerEvent, applyLocalTaskPatch, reconcileRejectedPause],
  );

  const autoPauseActiveTimer = useCallback(
    (
      reason: string,
      pausedAt?: number,
      options?: { preferBeacon?: boolean },
    ) => {
      if (!timerState?.isRunning) return;
      if (timerState.ownerId && timerState.ownerId !== sessionIdRef.current) {
        return;
      }

      const nowMs = pausedAt ?? Date.now();
      const task = getTaskById(timerState.taskId);
      const baseTimer: TimerState = {
        ...timerState,
        isRunning: false,
        isGloballyLocked: false,
        pausedAt: nowMs,
      };
      const updatedTimer: TimerState = {
        ...baseTimer,
        remainingSeconds: calculateRemainingSeconds(task, baseTimer, nowMs),
      };

      setTimerState(updatedTimer);
      setPausedTimer(updatedTimer);
      saveTimerToStorage(updatedTimer);
      applyLocalTaskPatch(timerState.taskId, { status: "paused" });
      void logTimerEvent(timerState.taskId, reason, nowMs, options);
    },
    [applyLocalTaskPatch, getTaskById, logTimerEvent, saveTimerToStorage, timerState],
  );

  useEffect(() => {
    flushTimerEventQueue();
  }, [flushTimerEventQueue]);

  useEffect(() => {
    const handleOnline = () => {
      flushTimerEventQueue();
    };
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [flushTimerEventQueue]);

  const loadTimerFromStorage = useCallback(() => {
    try {
      const recoveryRaw = sessionStorage.getItem(REFRESH_RECOVERY_KEY);
      const navigationType = performance
        .getEntriesByType("navigation")
        .map((entry) => (entry as PerformanceNavigationTiming).type)[0];
      const isRefreshRecovery = navigationType === "reload" && !!recoveryRaw;
      const raw = isRefreshRecovery
        ? recoveryRaw
        : localStorage.getItem(RUN_KEY) ?? localStorage.getItem("taskTimer");
      const lockRaw =
        localStorage.getItem(LOCK_KEY) ??
        localStorage.getItem("globalTimerLock");

      if (raw) {
        const timerData = JSON.parse(raw) as StoredTimer;
        if (isRefreshRecovery) {
          sessionStorage.removeItem(REFRESH_RECOVERY_KEY);
        }
        const task =
          tasksRef.current.find((t) => t.id === timerData.taskId) ??
          completedTasksFromServer.find((t) => t.id === timerData.taskId);
        if (task?.status === "completed" || task?.status === "qc_approved") {
          localStorage.removeItem(RUN_KEY);
          const key = pauseStorageKey(clientId);
          const remainingPaused = readPausedTimers(key).filter((paused) => paused.taskId !== timerData.taskId);
          if (remainingPaused.length) localStorage.setItem(key, JSON.stringify(remainingPaused));
          else localStorage.removeItem(key);
          setPausedTimers(remainingPaused);
          localStorage.removeItem("taskTimer");
          localStorage.removeItem(LOCK_KEY);
          localStorage.removeItem("globalTimerLock");
          setTimerState(null);
          setPausedTimer(null);
          setGlobalTimerLock({
            isLocked: false,
            taskId: null,
            agentId: null,
            taskName: null,
          });
          return null;
        }
        const savedAt = timerData.savedAt ?? Date.now();
        const ownedByThisTab =
          !!timerData.ownerId && timerData.ownerId === sessionIdRef.current;
        const allowAutoPause = !timerData.ownerId || ownedByThisTab;

        let remaining = isFiniteNumber(timerData.remainingSeconds)
          ? timerData.remainingSeconds
          : 0;
        if (timerData.isRunning) {
          const elapsed = Math.floor((Date.now() - savedAt) / 1000);
          remaining -= elapsed;
        }

        const totalSeconds =
          isFiniteNumber(timerData.totalSeconds) && timerData.totalSeconds > 0
            ? timerData.totalSeconds
            : Math.max(
                0,
                remaining +
                  Math.max(
                    0,
                    isFiniteNumber(timerData.baseSpentSeconds)
                      ? timerData.baseSpentSeconds
                      : 0,
                  ),
              );
        const baseSpentSeconds = isFiniteNumber(timerData.baseSpentSeconds)
          ? timerData.baseSpentSeconds
          : Math.max(0, totalSeconds - remaining);

        const pausedAt = timerData.isRunning
          ? undefined
          : (timerData.pausedAt ?? timerData.savedAt ?? Date.now());

        if (
          timerData.isRunning &&
          allowAutoPause &&
          !isRefreshRecovery &&
          Date.now() - savedAt > AUTO_PAUSE_THRESHOLD_MS
        ) {
          const baseTimer: TimerState = {
            taskId: timerData.taskId,
            remainingSeconds: isFiniteNumber(timerData.remainingSeconds)
              ? timerData.remainingSeconds
              : remaining,
            isRunning: false,
            totalSeconds,
            isGloballyLocked: false,
            lockedByAgent: timerData.lockedByAgent,
            startedAt: timerData.startedAt || savedAt,
            pausedAt: savedAt,
            ownerId: timerData.ownerId,
            baseSpentSeconds,
          };
          const autoPaused: TimerState = {
            ...baseTimer,
            remainingSeconds: calculateRemainingSeconds(
              task,
              baseTimer,
              savedAt,
            ),
          };

          setTimerState(autoPaused);
          setPausedTimer(autoPaused);
          saveTimerToStorage(autoPaused);
          void logTimerEvent(
            timerData.taskId,
            `${AUTO_PAUSE_REASON}_RECOVERY`,
            savedAt,
          );

          const taskName = task?.name || "Unknown Task";
          toast.info(`Timer auto-paused for "${taskName}".`);
          return autoPaused;
        }

        const restored: TimerState = {
          taskId: timerData.taskId,
          remainingSeconds: remaining,
          isRunning: !!timerData.isRunning,
          totalSeconds,
          isGloballyLocked: !!timerData.isGloballyLocked,
          lockedByAgent: timerData.lockedByAgent,
          startedAt: timerData.startedAt || Date.now(),
          pausedAt,
          ownerId: timerData.ownerId,
          baseSpentSeconds,
        };

        setTimerState(restored);
        if (isRefreshRecovery && restored.isRunning) {
          saveTimerToStorage(restored);
        }
        if (restored.isRunning && timerData.savedAt) {
          lastTimerSaveRef.current = timerData.savedAt;
        }

        const lock = lockRaw ? (JSON.parse(lockRaw) as GlobalTimerLock) : null;
        if (lock) {
          setGlobalTimerLock(lock);
        }

        const taskName = task?.name || lock?.taskName || "Unknown Task";
        toast.info(
          restored.isRunning
            ? `Timer restored`
            : `Paused timer data available".`,
        );
        return restored;
      }

      const recoveredRunningTimer = tasksRef.current
        .filter((task) => task.status === "in_progress")
        .map((task) => timerStateFromHistory(task, agentId))
        .filter((timer): timer is TimerState => Boolean(timer?.isRunning))
        .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))[0];
      if (recoveredRunningTimer) {
        const restored = {
          ...recoveredRunningTimer,
          ownerId: sessionIdRef.current,
        };
        setTimerState(restored);
        saveTimerToStorage(restored);
        lastTimerSaveRef.current = Date.now();
        const recoveredTask = tasksRef.current.find((task) => task.id === restored.taskId);
        const lock: GlobalTimerLock = {
          isLocked: true,
          taskId: restored.taskId,
          agentId,
          taskName: recoveredTask?.name ?? null,
        };
        setGlobalTimerLock(lock);
        localStorage.setItem(LOCK_KEY, JSON.stringify(lock));
        localStorage.setItem("globalTimerLock", JSON.stringify(lock));
        toast.info("Timer restored from saved task history.");
        return restored;
      }
    } catch (e) {
      console.error("Failed to load timer:", e);
    }
    return null;
  }, [
    agentId,
    completedTasksFromServer,
    getTaskById,
    logTimerEvent,
    saveTimerToStorage,
    setGlobalTimerLock,
  ]);

  useEffect(() => {
    if (isInitialLoading || isLoadingCompletedTasks) return;
    loadTimerFromStorage();
    loadPausedFromStorage();
  }, [isInitialLoading, isLoadingCompletedTasks, loadPausedFromStorage, loadTimerFromStorage]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (!event.key) return;
      if (event.key === pauseStorageKey(clientId)) void mutate();
      if (
        event.key === RUN_KEY ||
        event.key === pauseStorageKey(clientId) ||
        event.key === LOCK_KEY ||
        event.key === "taskTimer" ||
        event.key === "globalTimerLock"
      ) {
        loadTimerFromStorage();
        loadPausedFromStorage();
      }
    };

    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [clientId, loadPausedFromStorage, loadTimerFromStorage, mutate]);

  useEffect(() => {
    const syncFromVisibility = () => {
      if (document.visibilityState !== "visible") return;
      loadTimerFromStorage();
      loadPausedFromStorage();
    };

    window.addEventListener("focus", syncFromVisibility);
    document.addEventListener("visibilitychange", syncFromVisibility);
    return () => {
      window.removeEventListener("focus", syncFromVisibility);
      document.removeEventListener("visibilitychange", syncFromVisibility);
    };
  }, [loadPausedFromStorage, loadTimerFromStorage]);

  useEffect(() => {
    const handleOffline = () => {
      autoPauseActiveTimer(`${AUTO_PAUSE_REASON}_OFFLINE`);
    };
    window.addEventListener("offline", handleOffline);
    return () => window.removeEventListener("offline", handleOffline);
  }, [autoPauseActiveTimer]);

  useEffect(() => {
    const handlePageHide = (event: PageTransitionEvent) => {
      if (event.persisted || pageExitHandledRef.current) return;
      pageExitHandledRef.current = true;
      if (
        timerState?.isRunning &&
        (!timerState.ownerId || timerState.ownerId === sessionIdRef.current)
      ) {
        const now = Date.now();
        const task = getTaskById(timerState.taskId);
        const recovery: StoredTimer = {
          ...timerState,
          remainingSeconds: calculateRemainingSeconds(task, timerState, now),
          savedAt: now,
          agentId,
        };
        try {
          sessionStorage.setItem(REFRESH_RECOVERY_KEY, JSON.stringify(recovery));
        } catch {}
      }
      autoPauseActiveTimer(`${AUTO_PAUSE_REASON}_UNLOAD`, Date.now(), {
        preferBeacon: true,
      });
    };
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("beforeunload", handlePageHide as any);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("beforeunload", handlePageHide as any);
    };
  }, [agentId, autoPauseActiveTimer, getTaskById, timerState]);

  useEffect(() => {
    if (!timerState) return;
    const task = getTaskById(timerState.taskId);
    if (!task) return;
    const nowMs = timerState.isRunning
      ? Date.now()
      : (timerState.pausedAt ?? Date.now());
    const nextRemaining = calculateRemainingSeconds(task, timerState, nowMs);
    if (nextRemaining !== timerState.remainingSeconds) {
      setTimerState((prev) => {
        if (!prev || prev.taskId !== timerState.taskId) return prev;
        if (prev.remainingSeconds === nextRemaining) return prev;
        return { ...prev, remainingSeconds: nextRemaining };
      });
    }
  }, [
    timerState,
    timerState?.taskId,
    timerState?.isRunning,
    timerState?.pausedAt,
    tasksFromServer,
    pinnedTask,
    getTaskById,
  ]);

  useEffect(() => {
    if (!pausedTimer) return;
    const task = getTaskById(pausedTimer.taskId);
    if (!task) return;
    const nowMs = pausedTimer.pausedAt ?? Date.now();
    const nextRemaining = calculateRemainingSeconds(task, pausedTimer, nowMs);
    if (nextRemaining !== pausedTimer.remainingSeconds) {
      setPausedTimer((prev) => {
        if (!prev || prev.taskId !== pausedTimer.taskId) return prev;
        if (prev.remainingSeconds === nextRemaining) return prev;
        return { ...prev, remainingSeconds: nextRemaining };
      });
    }
  }, [
    pausedTimer,
    pausedTimer?.taskId,
    pausedTimer?.pausedAt,
    tasksFromServer,
    pinnedTask,
    getTaskById,
  ]);

  const isTaskDisabled = useCallback((_taskId: string) => false, []);
  const isAnyTimerRunning = globalTimerLock.isLocked;
  const isBackButtonDisabled = isAnyTimerRunning;

  const handleStartTimer = useCallback(
    async (taskId: string) => {
      const task = tasks.find((t) => t.id === taskId);
      if (!task?.idealDurationMinutes) return;

      if (globalTimerLock.isLocked && timerState?.taskId !== taskId) {
        toast.error("Please Pause the current running task!!!");
        return;
      }

      const pauseKey = pauseStorageKey(clientId);
      const savedPausedTimers = readPausedTimers(pauseKey);
      const pausedForTask = savedPausedTimers.find((paused) => paused.taskId === taskId) ??
        (task.status === "paused" ? timerStateFromHistory(task, agentId) : null);

      const last = task.pauseReasons?.at(-1);
      try {
        const response = await fetch(`/api/tasks/${taskId}/pause`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(task.status === "paused" && task.resumeApprovalRequired === true && !last?.resumeRequest?.approval
            ? { action: "requestResume", pauseId: last?.id ?? last?.timestamp }
            : { reason: task.status === "paused" ? TIMER_RESUME_REASON : TIMER_START_REASON }),
        });
        const patch = await response.json();
        if (!response.ok) {
          toast.error(patch.message || "Failed to start timer");
          void mutate();
          return;
        }
        applyLocalTaskPatch(taskId, patch);
        if (patch.status === "paused") {
          toast.success("Resume request sent for approval.");
          void mutate();
          return;
        }
        applyStatusDelta(task.status, patch.status);

        const pausedSnapshot =
          pausedForTask && !pausedForTask.isRunning
            ? pausedForTask
            : null;
        const fallbackTotalSeconds = (task.idealDurationMinutes ?? 0) * 60;
        const totalSeconds =
          pausedSnapshot &&
          isFiniteNumber(pausedSnapshot.totalSeconds) &&
          pausedSnapshot.totalSeconds > 0
            ? pausedSnapshot.totalSeconds
            : fallbackTotalSeconds;

        // Prefer paused snapshot progress for resume, fallback to DB minutes.
        const pausedBaseSpent =
          pausedSnapshot && isFiniteNumber(pausedSnapshot.baseSpentSeconds)
            ? pausedSnapshot.baseSpentSeconds
            : pausedSnapshot && isFiniteNumber(pausedSnapshot.remainingSeconds)
              ? Math.max(0, totalSeconds - pausedSnapshot.remainingSeconds)
              : undefined;
        const baseSpentSeconds = Math.max(
          0,
          pausedBaseSpent ?? (task.actualDurationMinutes ?? 0) * 60,
        );

        const remainingSeconds =
          pausedSnapshot && isFiniteNumber(pausedSnapshot.remainingSeconds)
            ? pausedSnapshot.remainingSeconds
            : totalSeconds - baseSpentSeconds;

        const resumeAt = Date.now();

        const newTimer: TimerState = {
          taskId,
          remainingSeconds,
          isRunning: true,
          totalSeconds:
            totalSeconds > 0 ? totalSeconds : Math.max(1, Math.abs(remainingSeconds)),
          isGloballyLocked: true,
          lockedByAgent: agentId,

          // ✅ important
          baseSpentSeconds,
          startedAt: resumeAt,
          pausedAt: undefined,
          ownerId: sessionIdRef.current,
        };

        setPausedTimer(null);
        setTimerState(newTimer);
        saveTimerToStorage(newTimer);
        lastTimerSaveRef.current = resumeAt;

        void mutate();

        toast.success("Timer started");
      } catch {
        toast.error("Failed to start timer");
      }
    },
    [
      tasks,
      clientId,
      timerState,
      globalTimerLock.isLocked,
      pausedTimer,
      saveTimerToStorage,
      applyStatusDelta,
      agentId,
      mutate,
      applyLocalTaskPatch,
    ],
  );

  const handlePauseTimer = useCallback(
    (taskId: string, pausedAt?: number, patch?: Partial<Task>) => {
      if (!timerState || timerState.taskId !== taskId) return;
      const taskInfo = tasks.find((t) => t.id === taskId);

      const nowMs = pausedAt ?? Date.now();
      const totalSeconds =
        isFiniteNumber(timerState.totalSeconds) && timerState.totalSeconds > 0
          ? timerState.totalSeconds
          : (taskInfo?.idealDurationMinutes ?? 0) * 60;
      const derivedBaseFromRemaining = Math.max(
        0,
        totalSeconds - (isFiniteNumber(timerState.remainingSeconds) ? timerState.remainingSeconds : 0),
      );

      // ✅ Accumulate spent time WITHOUT DATE HISTORY
      const prevBase = isFiniteNumber(timerState.baseSpentSeconds)
        ? timerState.baseSpentSeconds
        : derivedBaseFromRemaining;
      const sessionElapsed = timerState.startedAt
        ? Math.floor((nowMs - timerState.startedAt) / 1000)
        : 0;

      const nextBaseSpentSeconds = Math.max(0, prevBase + sessionElapsed);

      const nextRemainingSeconds = totalSeconds - nextBaseSpentSeconds;

      const updatedTimer: TimerState = {
        ...timerState,
        isRunning: false,
        isGloballyLocked: false,
        pausedAt: nowMs,
        totalSeconds,

        // ✅ important
        baseSpentSeconds: nextBaseSpentSeconds,
        startedAt: undefined, // ✅ clear current session start
        remainingSeconds: nextRemainingSeconds,
      };

      setTimerState(updatedTimer);
      setPausedTimer(updatedTimer);
      saveTimerToStorage(updatedTimer);

      applyLocalTaskPatch(taskId, { ...patch, status: "paused" });
      applyStatusDelta(taskInfo?.status, "paused");
      void mutate();
      toast.info(patch?.approvalRequired === false ? "Task paused." : "Paused. Waiting for approval.");
    },
    [timerState, tasks, applyLocalTaskPatch, applyStatusDelta, mutate, saveTimerToStorage],
  );

  const handleResetTimer = useCallback(
    (taskId: string) => {
      if (timerState?.taskId === taskId) {
        const task = tasks.find((t) => t.id === taskId);
        if (!task?.idealDurationMinutes) return;

        const totalSeconds = task.idealDurationMinutes * 60;

        try {
          const key = pauseStorageKey(clientId);
          const remaining = readPausedTimers(key).filter((paused) => paused.taskId !== taskId);
          if (remaining.length) localStorage.setItem(key, JSON.stringify(remaining));
          else localStorage.removeItem(key);
          setPausedTimers(remaining);
        } catch {}

        const updatedTimer: TimerState = {
          taskId,
          remainingSeconds: totalSeconds,
          isRunning: false,
          totalSeconds,
          isGloballyLocked: false,
          startedAt: undefined,
          pausedAt: undefined,
        };

        setTimerState(updatedTimer);
        saveTimerToStorage(null);

        if (pausedTimer?.taskId === taskId) {
          setPausedTimer(null);
        }

        toast.info("Timer reset.");
      }
    },
    [timerState, tasks, clientId, saveTimerToStorage, pausedTimer],
  );

  const formatDuration = (minutes: number): string => {
    if (minutes < 60) return `${minutes}m`;
    const hours = Math.floor(minutes / 60);
    const remaining = minutes % 60;
    return remaining > 0 ? `${hours}h ${remaining}m` : `${hours}h`;
  };

  const stopTimerNow = useCallback(
    (taskId: string) => {
      if (timerState?.taskId !== taskId) return;

      const snapshot = timerState;
      setTimerState(null);
      saveTimerToStorage(null);
      try {
        const key = pauseStorageKey(clientId);
        const remaining = readPausedTimers(key).filter((paused) => paused.taskId !== taskId);
        if (remaining.length) localStorage.setItem(key, JSON.stringify(remaining));
        else localStorage.removeItem(key);
        setPausedTimers(remaining);
      } catch {}
      try {
        localStorage.removeItem(RUN_KEY);
      } catch {}


      return snapshot;
    },
    [timerState, clientId, saveTimerToStorage],
  );

  const completeTaskWithActualDuration = useCallback(
    async (
      actualDurationMinutes: number | undefined,
      performanceRating: "Excellent" | "Good" | "Average" | "Poor" | "Lazy",
      remainingAtComplete: number | null,
    ) => {
      const rollback = stopTimerNow(taskToComplete.id);

      try {
        const updates: any = {
          status: "completed",
          completedAt: new Date().toISOString(),
        };
        if (completionLink?.trim())
          updates.completionLink = completionLink.trim();
        if (username?.trim()) updates.username = username.trim();
        if (email?.trim()) updates.email = email.trim();
        if (password?.trim()) updates.password = password;
        if (completionNotes.trim() || completionNotes === "") {
          updates.notes = completionNotes.trim() || null;
        }
        if (typeof actualDurationMinutes === "number") {
          updates.actualDurationMinutes = actualDurationMinutes;
          updates.performanceRating = performanceRating;
        }

        await handleUpdateTask(taskToComplete.id, updates);

        applyLocalTaskPatch(taskToComplete.id, updates);

        setIsCompletionConfirmOpen(false);
        setTaskToComplete(null);
        setCompletionLink("");
        setUsername("");
        setEmail("");
        setPassword("");
        setCompletionNotes("");

        // Refresh tasks to get real-time completion status
        await refreshTasks();

        if (
          timerState?.taskId === taskToComplete.id &&
          taskToComplete.idealDurationMinutes
        ) {
          if ((remainingAtComplete ?? timerState?.remainingSeconds ?? 0) <= 0) {
            toast.success(
              `Task "${taskToComplete.name}" completed with overtime!`,
            );
          } else {
            toast.success(
              `Task "${taskToComplete.name}" completed ahead of schedule!`,
            );
          }
        } else {
          toast.success(`Task "${taskToComplete.name}" marked as completed!`);
        }
      } catch (e) {
        if (rollback) {
          setTimerState(rollback);
          if (rollback.isRunning) saveTimerToStorage(rollback);
        }
        console.error("Failed to complete task:", e);
        toast.error("Failed to complete task. Please try again.");
      }
    },
    [
      taskToComplete,
      timerState,
      completionLink,
      username,
      email,
      password,
      completionNotes,
      stopTimerNow,
      handleUpdateTask,
      applyLocalTaskPatch,
      saveTimerToStorage,
      refreshTasks,
    ],
  );

  const handleTaskCompletion = useCallback(async () => {
    if (!taskToComplete) return;

    let actualDurationMinutes = taskToComplete.actualDurationMinutes;
    let remainingAtComplete: number | null = null;
    let performanceRating: "Excellent" | "Good" | "Average" | "Poor" | "Lazy" =
      "Average";

    if (
      timerState?.taskId === taskToComplete.id &&
      taskToComplete.idealDurationMinutes
    ) {
      const nowMs = Date.now();
      const taskForTimer = getTaskById(taskToComplete.id);
      const effectiveRemaining = calculateRemainingSeconds(
        taskForTimer,
        timerState,
        nowMs,
      );
      remainingAtComplete = effectiveRemaining;
      const totalTimeUsedSeconds =
        (timerState.totalSeconds || 0) - (effectiveRemaining || 0);
      const mins = Math.ceil(totalTimeUsedSeconds / 60);
      actualDurationMinutes = Math.max(1, mins || 0);

      const ratio = actualDurationMinutes / taskToComplete.idealDurationMinutes;
      if (ratio <= 1.2) performanceRating = "Excellent";
      else if (ratio <= 1.5) performanceRating = "Good";
      else if (ratio <= 2.0) performanceRating = "Average";
      else if (ratio <= 3.0) performanceRating = "Poor";
      else performanceRating = "Lazy";
    }

    await completeTaskWithActualDuration(
      actualDurationMinutes,
      performanceRating,
      remainingAtComplete,
    );
  }, [
    taskToComplete,
    timerState,
    completeTaskWithActualDuration,
    stopTimerNow,
    getTaskById,
    handleUpdateTask,
    applyLocalTaskPatch,
  ]);

  const handleTaskCompletionWithElapsed = useCallback(
    async (elapsedMinutes?: number) => {
      if (!taskToComplete) return;

      let actualDurationMinutes = taskToComplete.actualDurationMinutes;
      let performanceRating:
        | "Excellent"
        | "Good"
        | "Average"
        | "Poor"
        | "Lazy" = "Average";

      if (elapsedMinutes !== undefined) {
        // Use elapsed minutes from CompletionDialog
        actualDurationMinutes = elapsedMinutes;

        // Calculate performance rating if we have ideal duration
        if (taskToComplete.idealDurationMinutes) {
          const ratio =
            actualDurationMinutes / taskToComplete.idealDurationMinutes;
          if (ratio <= 1.2) performanceRating = "Excellent";
          else if (ratio <= 1.5) performanceRating = "Good";
          else if (ratio <= 2.0) performanceRating = "Average";
          else if (ratio <= 3.0) performanceRating = "Poor";
          else performanceRating = "Lazy";
        }
      } else if (
        timerState?.taskId === taskToComplete.id &&
        taskToComplete.idealDurationMinutes
      ) {
        // Original logic: calculate from timer state
        const nowMs = Date.now();
        const taskForTimer = getTaskById(taskToComplete.id);
        const effectiveRemaining = calculateRemainingSeconds(
          taskForTimer,
          timerState,
          nowMs,
        );
        const remainingAtComplete = effectiveRemaining;
        const totalTimeUsedSeconds =
          (timerState.totalSeconds || 0) - (effectiveRemaining || 0);
        const mins = Math.ceil(totalTimeUsedSeconds / 60);
        actualDurationMinutes = Math.max(1, mins || 0);

        const ratio =
          actualDurationMinutes / taskToComplete.idealDurationMinutes;
        if (ratio <= 1.2) performanceRating = "Excellent";
        else if (ratio <= 1.5) performanceRating = "Good";
        else if (ratio <= 2.0) performanceRating = "Average";
        else if (ratio <= 3.0) performanceRating = "Poor";
        else performanceRating = "Lazy";
      }

      await completeTaskWithActualDuration(
        actualDurationMinutes,
        performanceRating,
        null,
      );
    },
    [
      taskToComplete,
      timerState,
      completeTaskWithActualDuration,
      stopTimerNow,
      getTaskById,
      handleUpdateTask,
      applyLocalTaskPatch,
    ],
  );

  const handleCompletionCancel = useCallback(() => {
    setIsCompletionConfirmOpen(false);
    setTaskToComplete(null);
    setCompletionLink("");
    setCompletionNotes("");
    setCustomJobLinks([]);
  }, []);

  const completeCustomJobWithActualDuration = useCallback(
    async (
      actualDurationMinutes: number | undefined,
      performanceRating: "Excellent" | "Good" | "Average" | "Poor" | "Lazy",
    ) => {
      const rollback = stopTimerNow(taskToComplete.id);

      try {
        const updates: any = {
          status: "completed",
          completedAt: new Date().toISOString(),
        };

        // Store links as comma-separated values in taskCompletionJson
        const validLinks = customJobLinks.filter(link => link.trim());
        if (validLinks.length > 0) {
          updates.taskCompletionJson = {
            links: validLinks.join(", "),
            count: validLinks.length,
          };
        }

        if (completionNotes.trim() || completionNotes === "") {
          updates.notes = completionNotes.trim() || null;
        }
        if (typeof actualDurationMinutes === "number") {
          updates.actualDurationMinutes = actualDurationMinutes;
          updates.performanceRating = performanceRating;
        }

        await handleUpdateTask(taskToComplete.id, updates);

        applyLocalTaskPatch(taskToComplete.id, updates);

        setIsCompletionConfirmOpen(false);
        setTaskToComplete(null);
        setCustomJobLinks([]);
        setCompletionNotes("");

        // Refresh tasks to get real-time completion status
        await refreshTasks();

        toast.success(`Custom Job completed with ${validLinks.length} link(s)!`);
      } catch (error) {
        console.error("Failed to complete custom job:", error);
        toast.error("Failed to complete custom job. Please try again.");
      }
    },
    [
      taskToComplete,
      customJobLinks,
      completionNotes,
      stopTimerNow,
      handleUpdateTask,
      applyLocalTaskPatch,
      refreshTasks,
    ],
  );

  const handleCustomJobCompletionWithElapsed = useCallback(
    async (elapsedMinutes?: number) => {
      if (!taskToComplete) return;

      let actualDurationMinutes: number | undefined;
      let performanceRating:
        | "Excellent"
        | "Good"
        | "Average"
        | "Poor"
        | "Lazy" = "Average";

      if (elapsedMinutes !== undefined) {
        // Use elapsed minutes from CustomJobCompletionDialog
        actualDurationMinutes = elapsedMinutes;

        // Calculate performance rating if we have ideal duration
        if (taskToComplete.idealDurationMinutes) {
          const ratio =
            actualDurationMinutes / taskToComplete.idealDurationMinutes;
          if (ratio <= 1.2) performanceRating = "Excellent";
          else if (ratio <= 1.5) performanceRating = "Good";
          else if (ratio <= 2.0) performanceRating = "Average";
          else if (ratio <= 3.0) performanceRating = "Poor";
          else performanceRating = "Lazy";
        }
      } else if (
        timerState?.taskId === taskToComplete.id &&
        taskToComplete.idealDurationMinutes
      ) {
        // Calculate from timer state
        const nowMs = Date.now();
        const taskForTimer = getTaskById(taskToComplete.id);
        const effectiveRemaining = calculateRemainingSeconds(
          taskForTimer,
          timerState,
          nowMs,
        );
        const totalTimeUsedSeconds =
          (timerState.totalSeconds || 0) - (effectiveRemaining || 0);
        const mins = Math.ceil(totalTimeUsedSeconds / 60);
        actualDurationMinutes = Math.max(1, mins || 0);

        const ratio =
          actualDurationMinutes / taskToComplete.idealDurationMinutes;
        if (ratio <= 1.2) performanceRating = "Excellent";
        else if (ratio <= 1.5) performanceRating = "Good";
        else if (ratio <= 2.0) performanceRating = "Average";
        else if (ratio <= 3.0) performanceRating = "Poor";
        else performanceRating = "Lazy";
      }

      await completeCustomJobWithActualDuration(
        actualDurationMinutes,
        performanceRating,
      );
    },
    [
      taskToComplete,
      timerState,
      completeCustomJobWithActualDuration,
      getTaskById,
    ],
  );

  const handleUpdateSelectedTasks = useCallback(
    async (
      action: "completed" | "pending" | "reassigned",
      completionLink?: string,
    ) => {
      if (action === "completed") {
        const tasksToComplete = selectedTasks
          .map((id) => tasks.find((t) => t.id === id))
          .filter(
            (t): t is Task => t !== undefined && t.status !== "completed",
          );

        if (tasksToComplete.length === 1) {
          setTaskToComplete(tasksToComplete[0]);
          setIsCompletionConfirmOpen(true);
          return;
        } else if (tasksToComplete.length > 1) {
          setIsBulkCompletionOpen(true);
          return;
        }
      }

      setIsUpdating(true);
      try {
        let successCount = 0;
        let errorCount = 0;

        for (const taskId of selectedTasks) {
          try {
            const updates: any = { status: action };

            if (action === "completed") {
              updates.completedAt = new Date().toISOString();
              if (completionLink && completionLink.trim()) {
                updates.completionLink = completionLink.trim();
              }
              const task = tasks.find((t) => t.id === taskId);
              if (timerState?.taskId === taskId && task?.idealDurationMinutes) {
                const nowMs = Date.now();
                const taskForTimer = getTaskById(taskId);
                const effectiveRemaining = calculateRemainingSeconds(
                  taskForTimer,
                  timerState,
                  nowMs,
                );
                const totalTimeUsedSeconds =
                  timerState.totalSeconds - effectiveRemaining;
                const actualDurationMinutes = Math.ceil(
                  totalTimeUsedSeconds / 60,
                );

                if (actualDurationMinutes > 0) {
                  updates.actualDurationMinutes = actualDurationMinutes;

                  const ratio =
                    actualDurationMinutes / task.idealDurationMinutes;
                  if (ratio <= 1.2) updates.performanceRating = "Excellent";
                  else if (ratio <= 1.5) updates.performanceRating = "Good";
                  else if (ratio <= 2.0) updates.performanceRating = "Average";
                  else if (ratio <= 3.0) updates.performanceRating = "Poor";
                  else updates.performanceRating = "Lazy";
                }
              }
            }

            const prevStatus =
              tasksRef.current.find((t) => t.id === taskId)?.status ?? null;
            await handleUpdateTask(taskId, updates);
            applyLocalTaskPatch(taskId, updates);
            if (updates.status) {
              applyStatusDelta(prevStatus, updates.status);
            }
            successCount++;

            if (action === "completed" && timerState?.taskId === taskId) {
              setTimerState(null);
              saveTimerToStorage(null);
            }
          } catch {
            errorCount++;
          }
        }

        if (successCount > 0) {
          toast.success(
            `Successfully updated ${successCount} task${
              successCount !== 1 ? "s" : ""
            } to ${action === "completed" ? "completed" : action}`,
          );
          // Refresh tasks to get real-time status updates
          await refreshTasks();
        }
        if (errorCount > 0) {
          toast.error(
            `Failed to update ${errorCount} task${errorCount !== 1 ? "s" : ""}`,
          );
        }
        setSelectedTasks([]);
        setIsStatusModalOpen(false);
        setIsBulkCompletionOpen(false);
        setBulkCompletionLink("");
      } catch (err: any) {
        console.error("Failed to update tasks:", err);
        toast.error("Failed to update tasks. Please try again.");
      } finally {
        setIsUpdating(false);
      }
    },
    [
      selectedTasks,
      handleUpdateTask,
      applyLocalTaskPatch,
      tasks,
      timerState,
      getTaskById,
      saveTimerToStorage,
      refreshTasks,
    ],
  );

  const handleBulkCompletion = useCallback(() => {
    handleUpdateSelectedTasks("completed", bulkCompletionLink);
  }, [handleUpdateSelectedTasks, bulkCompletionLink]);

  const handleBulkCompletionCancel = useCallback(() => {
    setIsBulkCompletionOpen(false);
    setBulkCompletionLink("");
  }, []);

  const filteredTasks = useMemo(() => tasks, [tasks]);

  const overdueCount = stats.overdue;

  // Latest timer state for the ticking interval below. Side effects (overdue
  // API call, toast, storage save) must not run inside a setState updater:
  // React may call updaters twice, which could fire them twice.
  const latestTimerRef = useRef(timerState);
  latestTimerRef.current = timerState;

  useEffect(() => {
    let interval: NodeJS.Timeout | null = null;
    if (timerState?.isRunning) {
      interval = setInterval(() => {
        const nowMs = Date.now();
        const prev = latestTimerRef.current;
        if (!prev || !prev.isRunning) return;
        const task = getTaskById(prev.taskId);
        const nextRemaining = calculateRemainingSeconds(task, prev, nowMs);
        if (nextRemaining === prev.remainingSeconds) return;

        const updatedTimer = {
          ...prev,
          remainingSeconds: nextRemaining,
        };
        // Only apply if nothing else changed the timer since we read it
        // (the next render refreshes latestTimerRef either way)
        setTimerState((cur) => (cur === prev ? updatedTimer : cur));

        const crossedOverdue =
          prev.remainingSeconds > 0 && nextRemaining <= 0;
        if (crossedOverdue) {
          if (task && task.status === "in_progress") {
            handleUpdateTask(prev.taskId, { status: "overdue" })
              .then(() => {
                toast.warning(`Task "${task.name}" is now overdue!`, {
                  description: "Timer has exceeded the ideal duration",
                  duration: 4000,
                });
              })
              .catch(() => console.error("Failed to set overdue"));
          }
        }

        const shouldSave =
          crossedOverdue || nowMs - lastTimerSaveRef.current >= 5000;
        if (shouldSave) {
          lastTimerSaveRef.current = nowMs;
          saveTimerToStorage(updatedTimer);
        }
      }, 1000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [
    timerState?.isRunning,
    saveTimerToStorage,
    handleUpdateTask,
    getTaskById,
  ]);

  const error = fetchError ? fetchError.message : null;

  if (isInitialLoading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center space-y-4">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto"></div>
          <p className="text-lg text-gray-600 dark:text-gray-400">
            Loading tasks...
          </p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center space-y-4">
          <div className="p-4 bg-red-100 dark:bg-red-900/30 rounded-full w-fit mx-auto">
            <Activity className="h-8 w-8 text-red-600 dark:text-red-400" />
          </div>
          <div className="space-y-2">
            <p className="text-lg font-medium text-red-600 dark:text-red-400">
              Error: {error}
            </p>
            <Button
              onClick={refreshTasks}
              className="bg-blue-600 hover:bg-blue-700"
            >
              <TrendingUp className="w-4 h-4 mr-2" />
              Retry
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const onBackToClients = () => {
    if (isAnyTimerRunning) {
      toast.error(
        "Cannot navigate back while a timer is running. Please pause or complete the task first.",
      );
      return;
    }
    onBack();
  };

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-hidden bg-background p-4 lg:p-6">
      <div className="space-y-5 w-full max-w-[100vw] overflow-x-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-card px-4 py-3 shadow-sm">
          <div className="flex items-center space-x-4">
            <Button
              variant="ghost"
              onClick={onBackToClients}
              className={`hover:bg-white/50 dark:hover:bg-gray-800/50 rounded-xl p-3 ${
                isBackButtonDisabled
                  ? "opacity-50 cursor-not-allowed hover:bg-transparent dark:hover:bg-transparent"
                  : ""
              }`}
              disabled={isBackButtonDisabled}
            >
              <ArrowLeft className="h-5 w-5 mr-2" />
              Back to Clients
            </Button>
            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                {clientName}
              </h1>
              <p className="text-sm text-muted-foreground">
                Task Management Dashboard
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-3 text-right">
            <span className="text-sm text-muted-foreground">
              Showing {visibleCount} of {totalTasks} tasks
            </span>
            <Button
              onClick={refreshTasks}
              variant="outline"
              size="sm"
              className="flex items-center gap-2 bg-transparent"
              disabled={isRefreshing}
            >
              <RefreshCw className="h-4 w-4" />
              {isRefreshing ? "Refreshing..." : "Refresh"}
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Card className="border border-border/70 bg-card shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Total Tasks
              </CardTitle>
              <div className="rounded-lg bg-muted p-2">
                <Activity className="h-5 w-5 text-muted-foreground" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight text-foreground">{stats.total}</div>
              <p className="text-xs text-muted-foreground mt-1">All assigned tasks</p>
            </CardContent>
          </Card>

          <Card className="border border-border/70 bg-card shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Completed
              </CardTitle>
              <div className="rounded-lg bg-muted p-2">
                <CheckCircle className="h-5 w-5 text-muted-foreground" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight text-foreground">
                {stats.completed}
              </div>
            </CardContent>
          </Card>

          <Card className="border border-border/70 bg-card shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                In Progress
              </CardTitle>
              <div className="rounded-lg bg-muted p-2">
                <Play className="h-5 w-5 text-muted-foreground" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight text-foreground">
                {stats.inProgress}
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                Currently working on
              </p>
            </CardContent>
          </Card>

          <Card className="border border-border/70 bg-card shadow-sm">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">Paused</CardTitle>
            </CardHeader>
            <CardContent className="text-2xl font-semibold text-orange-600">{stats.paused}</CardContent>
          </Card>

          <Card className="border border-border/70 bg-card shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Overdue
              </CardTitle>
              <div className="rounded-lg bg-muted p-2">
                <AlertCircle className="h-5 w-5 text-muted-foreground" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight text-foreground">
                {overdueCount}
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                Need immediate attention
              </p>
            </CardContent>
          </Card>

          <Card className="border border-border/70 bg-card shadow-sm">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                QC Approved
              </CardTitle>
              <div className="rounded-lg bg-muted p-2">
                <ShieldCheck className="h-5 w-5 text-muted-foreground" />
              </div>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold tracking-tight text-foreground">
                {stats.qc_approved}
              </div>
              <p className="text-xs text-muted-foreground mt-1">Approved by QC</p>
            </CardContent>
          </Card>
        </div>

        <div className="flex justify-end">
          <Dialog open={isClientModalOpen} onOpenChange={setIsClientModalOpen}>
            <DialogTrigger asChild>
              <Button className="rounded-lg" variant="outline">
                Open Client&apos;s Information
              </Button>
            </DialogTrigger>

            <DialogContent className="w-[95vw] max-w-6xl h-[90vh] overflow-y-auto overflow-x-hidden bg-transparent p-0">
              <div className="bg-card p-6">
                <DialogHeader className="mb-4">
                  <DialogTitle>{clientName}</DialogTitle>
                </DialogHeader>

                {clientData ? (
                  <Suspense fallback={<ClientDashboardSkeleton />}>
                    <ClientDashboard clientData={clientData} />
                  </Suspense>
                ) : (
                  <div className="py-8 text-center text-sm text-muted-foreground">
                    Loading client info...
                  </div>
                )}
              </div>
            </DialogContent>
          </Dialog>
        </div>

        <div className="max-w-full overflow-x-hidden">
          <TaskList
            clientName={clientName}
            agentId={agentId}
            tasks={tasks}
            filteredTasks={filteredTasks}
            pinnedTask={pinnedTask}
            focusTaskId={focusTaskId}
            overdueCount={overdueCount}
            searchTerm={searchTerm}
            setSearchTerm={setSearchTerm}
            statusFilter={statusFilter}
            setStatusFilter={setStatusFilter}
            priorityFilter={priorityFilter}
            setPriorityFilter={setPriorityFilter}
            totalTasks={totalTasks}
            onVisibleCountChange={setVisibleCount}
            selectedTasks={selectedTasks}
            setSelectedTasks={setSelectedTasks}
            timerState={timerState}
            handleStartTimer={handleStartTimer}
            handlePauseTimer={handlePauseTimer}
            isTaskDisabled={isTaskDisabled}
            viewMode={viewMode}
            setViewMode={setViewMode}
            onOpenStatusModal={() => setIsStatusModalOpen(true)}
            taskToComplete={taskToComplete}
            setTaskToComplete={setTaskToComplete}
            isCompletionConfirmOpen={isCompletionConfirmOpen}
            setIsCompletionConfirmOpen={setIsCompletionConfirmOpen}
            getStatusBadge={getStatusBadge}
            onTaskComplete={handleTaskCompletion}
            getPriorityBadge={getPriorityBadge}
            formatTimerDisplay={formatTimerDisplay}
            pausedTimer={pausedTimer}
            pausedTimers={pausedTimers}
            refreshTasks={refreshTasks}
            stopTimer={stopTimerNow}
            completedTasks={completedTasksFromServer}
          />
        </div>

        <TaskDialogs
          isStatusModalOpen={isStatusModalOpen}
          setIsStatusModalOpen={setIsStatusModalOpen}
          selectedTasks={selectedTasks}
          isUpdating={isUpdating}
          handleUpdateSelectedTasks={handleUpdateSelectedTasks}
          isCompletionConfirmOpen={isCompletionConfirmOpen}
          setIsCompletionConfirmOpen={setIsCompletionConfirmOpen}
          taskToComplete={taskToComplete}
          setTaskToComplete={setTaskToComplete}
          completionLink={completionLink}
          setCompletionLink={setCompletionLink}
          username={username}
          setUsername={setUsername}
          email={email}
          setEmail={setEmail}
          password={password}
          setPassword={setPassword}
          completionNotes={completionNotes}
          setCompletionNotes={setCompletionNotes}
          customJobLinks={customJobLinks}
          setCustomJobLinks={setCustomJobLinks}
          timerState={timerState}
          handleTaskCompletion={handleTaskCompletionWithElapsed}
          handleCustomJobCompletionWithElapsed={handleCustomJobCompletionWithElapsed}
          handleCompletionCancel={handleCompletionCancel}
          isBulkCompletionOpen={isBulkCompletionOpen}
          setIsBulkCompletionOpen={setIsBulkCompletionOpen}
          bulkCompletionLink={bulkCompletionLink}
          setBulkCompletionLink={setBulkCompletionLink}
          handleBulkCompletion={handleBulkCompletion}
          handleBulkCompletionCancel={handleBulkCompletionCancel}
          tasks={tasks}
          formatTimerDisplay={formatTimerDisplay}
          clientId={clientId}
          clientName={clientName}
          clientEmail={clientData?.email}
          pausedTimer={pausedTimer}
          pausedTimers={pausedTimers}
          refreshTasks={refreshTasks}
          stopTimer={stopTimerNow}
        />
      </div>
    </div>
  );
}
