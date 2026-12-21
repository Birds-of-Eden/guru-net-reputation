// components/client-tasks-view/TaskList.tsx

"use client";

import * as React from "react";
import { useMemo, useState, useEffect, useCallback, useRef } from "react";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  List,
  Grid3X3,
  Search,
  Calendar,
  CheckCircle,
  Clock,
  ArrowLeft,
  ArrowRight,
  ChevronsLeft,
  ChevronsRight,
  X,
} from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import ReassignNoteModal from "./ReassignNoteModal";
import type { TimerState } from "../client-tasks-view/client-tasks-view";

// Import the base Task type and extend it with additional properties
import type { Task as BaseTask } from "./client-tasks-view";
import TaskViews from "./TaskViews"; // ✅ Part-2 renderer

type Task = BaseTask & {
  reassignNotes?: string;
  username?: string | null;
  password?: string;
  email?: string | null;
  timerState?: any;
  assetUrl?: string;
  url?: string;
  actualDurationMinutes?: number | null;
};

const PAGE_SIZE_OPTIONS = [10, 20, 30, 50] as const;

function getPageWindow(current: number, total: number): Array<number | "ellipsis"> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  if (current <= 4) return [1, 2, 3, 4, 5, "ellipsis", total];
  if (current >= total - 3)
    return [1, "ellipsis", total - 4, total - 3, total - 2, total - 1, total];
  return [1, "ellipsis", current - 1, current, current + 1, "ellipsis", total];
}

export default function TaskList({
  clientName,
  agentId,
  tasks,
  filteredTasks,
  pinnedTask,
  focusTaskId,
  overdueCount,
  searchTerm,
  setSearchTerm,
  statusFilter,
  setStatusFilter,
  priorityFilter,
  setPriorityFilter,
  totalTasks,
  onVisibleCountChange,
  timerState,
  handleStartTimer,
  handlePauseTimer,
  isTaskDisabled,
  viewMode,
  setViewMode,
  setTaskToComplete,
  setIsCompletionConfirmOpen,
  getStatusBadge,
  getPriorityBadge,
  formatTimerDisplay,
  pausedTimer,
  refreshTasks,
  completedTasks,
}: {
  clientName: string;
  agentId: string;
  tasks: Task[];
  filteredTasks: Task[];
  pinnedTask?: Task | null;
  focusTaskId?: string | null;
  selectedTasks?: string[];
  setSelectedTasks: React.Dispatch<React.SetStateAction<string[]>>;
  overdueCount: number;
  searchTerm: string;
  setSearchTerm: (v: string) => void;
  statusFilter: string;
  setStatusFilter: (v: string) => void;
  priorityFilter: string;
  setPriorityFilter: (v: string) => void;
  totalTasks: number;
  onVisibleCountChange?: (count: number) => void;
  timerState: TimerState | null;
  handleStartTimer: (taskId: string) => void;
  handlePauseTimer: (taskId: string, pausedAt?: number) => void;
  isTaskDisabled: (taskId: string) => boolean;
  viewMode: "grid" | "list";
  setViewMode: (v: "grid" | "list") => void;
  onOpenStatusModal: () => void;
  taskToComplete: Task | null;
  setTaskToComplete: (t: Task | null) => void;
  isCompletionConfirmOpen: boolean;
  setIsCompletionConfirmOpen: (b: boolean) => void;
  onTaskComplete: (task: Task) => void;
  getStatusBadge: (status: string) => React.ReactElement;
  getPriorityBadge: (priority: string) => React.ReactElement;
  formatTimerDisplay: (seconds: number) => string;
  pausedTimer: TimerState | null;
  refreshTasks: () => Promise<void>;
  stopTimer: (taskId: string) => TimerState | undefined;
  completedTasks?: Task[];
}) {
  // 🔒 completed / qc_approved = read-only
  const isLocked = (t: Task) =>
    t.status === "completed" || t.status === "qc_approved";

  // State for reassign note modal
  const [isReassignNoteModalOpen, setIsReassignNoteModalOpen] = useState(false);
  const [selectedReassignNote, setSelectedReassignNote] = useState("");

  const showReassignNote = (note: string) => {
    setSelectedReassignNote(note);
    setIsReassignNoteModalOpen(true);
  };

  // ✅ Assetless ক্যাটাগরি
  const ASSETLESS_SET = new Set([
    "social activity",
    "blog posting",
    "graphics design",
  ]);
  const isAssetlessCategory = (t: Task) =>
    ASSETLESS_SET.has((t.category?.name ?? "").toLowerCase());
  const isSocialActivity = (t: Task) =>
    (t.category?.name ?? "").toLowerCase() === "social activity";

  const computeUrl = (t: Task): string | null => {
    const cl = (t.completionLink ?? "").trim();
    if (cl) return cl;
    if (isSocialActivity(t)) return cl || null;
    return (
      t.templateSiteAsset?.url ?? (t as any).assetUrl ?? (t as any).url ?? null
    );
  };

  const hideAssetSection = useMemo(
    () =>
      filteredTasks.length > 0 &&
      filteredTasks.every((t) => isAssetlessCategory(t)),
    [filteredTasks]
  );

  const [copied, setCopied] = useState<{
    id: string;
    type: "url" | "password" | "email" | "username";
  } | null>(null);

  const [visiblePasswords, setVisiblePasswords] = useState<Set<string>>(
    new Set()
  );

  // Pagination state
  const [pageSize, setPageSize] = useState(10);
  const [pageSizePreferenceLoaded, setPageSizePreferenceLoaded] = useState(false);
  const taskListHeaderRef = useRef<HTMLDivElement | null>(null);
  const pageSizeStorageKey = `agent-task-page-size:${agentId}`;

  useEffect(() => {
    try {
      const stored = Number(localStorage.getItem(pageSizeStorageKey));
      if (PAGE_SIZE_OPTIONS.includes(stored as (typeof PAGE_SIZE_OPTIONS)[number])) {
        setPageSize(stored);
      }
    } catch {}
    setPageSizePreferenceLoaded(true);
  }, [pageSizeStorageKey]);

  useEffect(() => {
    if (!pageSizePreferenceLoaded) return;
    try {
      localStorage.setItem(pageSizeStorageKey, String(pageSize));
    } catch {}
  }, [pageSize, pageSizePreferenceLoaded, pageSizeStorageKey]);

  const [pageByTab, setPageByTab] = useState<Record<string, number>>({
    today: 1,
    tomorrow: 1,
    upcoming: 1,
    reassigned: 1,
    completed: 1,
  });

  // A status change can shrink the current result set below its current page.
  useEffect(() => {
    setPageByTab((pages) =>
      Object.fromEntries(Object.keys(pages).map((tab) => [tab, 1]))
    );
  }, [statusFilter, searchTerm, priorityFilter, pageSize]);

  // Always keep in_progress tasks at top
  const isInProgressTask = (task: Task) =>
    String(task.status).trim().toLowerCase().replace(/[\s-]+/g, "_") === "in_progress";
  const sortWithInProgressFirst = (list: Task[]) => {
    const inProgress = list.filter(isInProgressTask);
    const others = list.filter((t) => !isInProgressTask(t));
    return [...inProgress, ...others];
  };

  const handleCopy = async (
    text: string,
    id: string,
    type: "url" | "password" | "email" | "username",
    revealAllowed?: boolean
  ) => {
    if (!text || revealAllowed === false) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied({ id, type });
      setTimeout(() => setCopied(null), 1200);
    } catch {}
  };

  const isPasswordVisible = (id: string) => visiblePasswords.has(id);
  const togglePassword = (id: string) =>
    setVisiblePasswords((prev) => {
      const s = new Set(prev);
      s.has(id) ? s.delete(id) : s.add(id);
      return s;
    });

  const [lastKnownUrl, setLastKnownUrl] = useState<Map<string, string>>(
    new Map()
  );

  useEffect(() => {
    if (!filteredTasks?.length) return;
    setLastKnownUrl((prev) => {
      const next = new Map(prev);
      for (const t of filteredTasks) {
        const u = computeUrl(t);
        if (u) next.set(t.id, u);
      }
      return next;
    });
  }, [filteredTasks]);

  const getDisplayUrl = (t: Task) =>
    computeUrl(t) ?? lastKnownUrl.get(t.id) ?? null;

  const canReveal = (t: Task, timer: TimerState | null) => {
    const isActive = timer?.taskId === t.id && timer?.isRunning;
    return t.status !== "pending" || isActive;
  };

  const mask = (s?: string | null) => (s ? "*********" : "N/A");

  const isReassignedLike = (task: Task) => {
    if (task.status === "reassigned") {
      return true;
    }

    if (
      task.reassignNotes &&
      task.status !== "completed" &&
      task.status !== "qc_approved"
    ) {
      return true;
    }

    return false;
  };

  // ✅ Complete only if timer is running for this task
  const onRequestComplete = (task: Task) => {
    if (isLocked(task)) return;
    const isTimerActive =
      timerState?.taskId === task.id && timerState?.isRunning;
    if (!isTimerActive) return;
    setTaskToComplete(task);
    setIsCompletionConfirmOpen(true);
  };

  // তারিখ ভিত্তিক টাস্ক গ্রুপিং
  const groupTasksByDate = (tasks: Task[]) => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const groups = {
      today: [] as Task[],
      tomorrow: [] as Task[],
      upcoming: [] as Task[],
      reassigned: [] as Task[],
      completed: [] as Task[],
      qc_approved: [] as Task[],
      overdue: [] as Task[],
    };

    tasks.forEach((task) => {
      // First check if task is completed or QC approved
      if (task.status === "completed") {
        groups.completed.push(task);
        return;
      }
      if (task.status === "qc_approved") {
        groups.qc_approved.push(task);
        return;
      }

      // Then check if task is reassigned or has reassign notes
      if (isReassignedLike(task)) {
        groups.reassigned.push(task);
        return;
      }

      // Then handle by due date for non-completed tasks
      if (!task.dueDate) {
        groups.upcoming.push(task);
        return;
      }

      const dueDate = new Date(task.dueDate);
      dueDate.setHours(0, 0, 0, 0);

      if (dueDate.getTime() === today.getTime()) {
        groups.today.push(task);
      } else if (dueDate.getTime() === tomorrow.getTime()) {
        groups.tomorrow.push(task);
      } else if (dueDate.getTime() > tomorrow.getTime()) {
        groups.upcoming.push(task);
      } else {
        // Due date is before today, so it's overdue
        groups.overdue.push(task);
      }
    });

    return groups;
  };

  const getTabForTask = (task: Task) => {
    if (task.status === "completed") return "completed";
    if (task.status === "qc_approved") return "qc_approved";
    if (isReassignedLike(task)) return "reassigned";
    if (!task.dueDate) return "upcoming";

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const dueDate = new Date(task.dueDate);
    dueDate.setHours(0, 0, 0, 0);

    if (dueDate.getTime() === today.getTime()) return "today";
    if (dueDate.getTime() === tomorrow.getTime()) return "tomorrow";
    if (dueDate.getTime() > tomorrow.getTime()) return "upcoming";
    return "overdue";
  };

  const taskGroups = groupTasksByDate(filteredTasks);
  const [activeTab, setActiveTab] = useState("today");
  const realtimeRefreshInFlight = useRef(false);
  const handleTabChange = useCallback((value: string) => {
    setActiveTab(value);
    setPageByTab((p) => ({ ...p, [value]: 1 }));
  }, []);

  useEffect(() => {
    if (!focusTaskId) return;
    const focusTask =
      tasks.find((t) => t.id === focusTaskId) ?? pinnedTask ?? null;
    if (!focusTask) return;
    const targetTab = getTabForTask(focusTask);
    if (targetTab !== activeTab) {
      handleTabChange(targetTab);
    }
  }, [focusTaskId, tasks, pinnedTask, activeTab, handleTabChange]);

  // Use completedTasks prop for completed tab, otherwise fall back to grouped completed tasks
  // Combine completedTasks (from props) with qc_approved tasks
  const allCompletedTasks = [
    ...(completedTasks || taskGroups.completed),
    ...taskGroups.qc_approved,
  ];

  // Lightweight polling + tab visibility refresh to keep data fresh without manual reloads.
  useEffect(() => {
    const tick = async () => {
      if (realtimeRefreshInFlight.current) return;
      if (typeof document !== "undefined" && document.hidden) return;
      realtimeRefreshInFlight.current = true;
      try {
        await refreshTasks();
      } catch (err) {
        console.error("Realtime refresh failed", err);
      } finally {
        realtimeRefreshInFlight.current = false;
      }
    };

    // Fallback only: task changes now arrive in real time ("task:changed" via
    // components/realtime/RealtimeBridge.tsx), so this no longer polls every 10s.
    const interval = setInterval(tick, 60000);
    return () => clearInterval(interval);
  }, [refreshTasks]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.hidden) return;
      void refreshTasks();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () =>
      document.removeEventListener("visibilitychange", handleVisibility);
  }, [refreshTasks]);

  // Additional refresh when switching tabs
  useEffect(() => {
    void refreshTasks();
  }, [activeTab, refreshTasks]);

  // তারিখ ফরম্যাট ফাংশন
  const formatDate = (date: Date) => {
    return date.toLocaleDateString("en-US", {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  };

  const completedTabTasks = allCompletedTasks;
  const reassignedTasks = taskGroups.reassigned;

  // Step 1: Get raw tab tasks
  const rawTabTasks = useMemo(() => {
    switch (activeTab) {
      case "today":
        return taskGroups.today;
      case "tomorrow":
        return taskGroups.tomorrow;
      case "upcoming":
        return taskGroups.upcoming;
      case "reassigned":
        return reassignedTasks;
      case "completed":
        return completedTabTasks;
      case "overdue":
        return taskGroups.overdue;
      case "qc_approved":
        return taskGroups.qc_approved;
      default:
        return filteredTasks;
    }
  }, [
    activeTab,
    taskGroups,
    reassignedTasks,
    completedTabTasks,
    filteredTasks,
  ]);

  // Step 2: Apply the All Status priority, preserving each group’s tab order.
  const sortedTasks = useMemo(() => {
    const baseSorted = statusFilter === "all"
      ? sortWithInProgressFirst(rawTabTasks)
      : rawTabTasks;

    // Then apply pinned timer logic
    const pinnedTaskId =
      pinnedTask?.id ?? timerState?.taskId ?? pausedTimer?.taskId ?? null;
    const resolvedPinned =
      (pinnedTaskId &&
        (baseSorted.find((t) => t.id === pinnedTaskId) ??
          tasks.find((t) => t.id === pinnedTaskId) ??
          pinnedTask)) ||
      null;

    // Only include pinned task if it belongs to the current tab
    const shouldIncludePinned =
      resolvedPinned && baseSorted.some((t) => t.id === resolvedPinned.id);
    const unpinnedTasks = shouldIncludePinned
      ? baseSorted.filter((t) => t.id !== resolvedPinned.id)
      : baseSorted;
    // Under All Status, keep non-progress pinned tasks behind every in-progress
    // task. For an individual status filter, retain the existing pin-to-top behavior.
    const canPinToTop =
      statusFilter !== "all" ||
      Boolean(resolvedPinned && isInProgressTask(resolvedPinned));
    return shouldIncludePinned && resolvedPinned && canPinToTop
      ? [resolvedPinned, ...unpinnedTasks]
      : baseSorted;
  }, [rawTabTasks, pinnedTask, timerState, pausedTimer, tasks, statusFilter]);

  // Step 3: Paginate after sorting
  const totalPages = Math.ceil(sortedTasks.length / pageSize);
  const currentPage = Math.min(
    pageByTab[activeTab] ?? 1,
    Math.max(totalPages, 1),
  );
  useEffect(() => {
    setPageByTab((pages) => {
      const storedPage = pages[activeTab] ?? 1;
      const clampedPage = Math.min(storedPage, Math.max(totalPages, 1));
      return storedPage === clampedPage
        ? pages
        : { ...pages, [activeTab]: clampedPage };
    });
  }, [activeTab, totalPages]);

  const paginatedTasks = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return sortedTasks.slice(start, start + pageSize);
  }, [sortedTasks, currentPage, pageSize]);

  // Apply show more/less logic
  useEffect(() => {
    onVisibleCountChange?.(sortedTasks.length);
  }, [sortedTasks.length, onVisibleCountChange]);

  useEffect(() => {
    if (!focusTaskId) return;
    const node = document.getElementById(`task-${focusTaskId}`);
    if (node) {
      node.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [focusTaskId, activeTab, sortedTasks.length]);

  const goToPage = (page: number) => {
    const nextPage = Math.max(1, Math.min(totalPages || 1, page));
    setPageByTab((prev) => ({ ...prev, [activeTab]: nextPage }));
    requestAnimationFrame(() =>
      taskListHeaderRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      }),
    );
  };

  const renderPagination = () => {
    if (sortedTasks.length === 0) return null;
    const firstItem = (currentPage - 1) * pageSize + 1;
    const lastItem = Math.min(currentPage * pageSize, sortedTasks.length);
    const pageCount = Math.max(totalPages, 1);
    const pages = getPageWindow(currentPage, pageCount);
    const buttonClass = "h-8 min-w-8 px-2 rounded-md";

    return (
      <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card/80 px-3 py-3 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
          <span>
            Showing <strong className="font-medium text-foreground">{firstItem}–{lastItem}</strong> of{" "}
            <strong className="font-medium text-foreground">{sortedTasks.length}</strong> tasks
          </span>
          <span className="whitespace-nowrap">Page {currentPage} of {pageCount}</span>
          <div className="flex items-center gap-2">
            <span className="whitespace-nowrap">Rows per page</span>
            <Select
              value={String(pageSize)}
              onValueChange={(value) => {
                setPageSize(Number(value));
                setPageByTab((prev) => ({ ...prev, [activeTab]: 1 }));
              }}
            >
              <SelectTrigger aria-label="Rows per page" className="h-8 w-[72px] rounded-md">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAGE_SIZE_OPTIONS.map((size) => (
                  <SelectItem key={size} value={String(size)}>{size}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <nav aria-label="Task pagination" className="flex flex-wrap items-center justify-start gap-1 sm:justify-end">
          <Button aria-label="First page" title="First page" size="sm" variant="outline" className={buttonClass} disabled={currentPage === 1} onClick={() => goToPage(1)}>
            <ChevronsLeft className="h-4 w-4" />
          </Button>
          <Button aria-label="Previous page" title="Previous page" size="sm" variant="outline" className={buttonClass} disabled={currentPage === 1} onClick={() => goToPage(currentPage - 1)}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          {pages.map((page, index) => page === "ellipsis" ? (
            <span key={`ellipsis-${index}`} aria-hidden="true" className="px-1 text-muted-foreground">…</span>
          ) : (
            <Button
              key={page}
              size="sm"
              variant={page === currentPage ? "default" : "outline"}
              className={buttonClass}
              aria-label={`Page ${page}`}
              aria-current={page === currentPage ? "page" : undefined}
              onClick={() => goToPage(page)}
            >
              {page}
            </Button>
          ))}
          <Button aria-label="Next page" title="Next page" size="sm" variant="outline" className={buttonClass} disabled={currentPage >= pageCount} onClick={() => goToPage(currentPage + 1)}>
            <ArrowRight className="h-4 w-4" />
          </Button>
          <Button aria-label="Last page" title="Last page" size="sm" variant="outline" className={buttonClass} disabled={currentPage >= pageCount} onClick={() => goToPage(pageCount)}>
            <ChevronsRight className="h-4 w-4" />
          </Button>
        </nav>
      </div>
    );
  };

  return (
    <div className="w-full overflow-x-hidden text-foreground">
      {/* Keep sticky controls above the list but below portaled task dialogs. */}
      <Card className="isolate overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm">
        <div className="border-b border-border/70 bg-card">
          <CardHeader className="pb-5">
            <div className="grid grid-cols-1 md:grid-cols-5 gap-6 items-center w-full">
              <div className="col-span-2 flex items-center space-x-4 min-w-0">
                <div className="rounded-lg bg-primary/10 p-2.5 text-primary">
                  <Calendar className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
                    Task Management
                  </CardTitle>
                  <CardDescription className="mt-1 text-sm font-medium text-muted-foreground">
                    Managing tasks for{" "}
                    <span className="font-bold text-violet-700 dark:text-violet-400">
                      {clientName}
                    </span>
                  </CardDescription>
                </div>
              </div>

              <div className="col-span-3 flex justify-end">
                <div className="flex items-center rounded-lg border border-border bg-muted/40 p-1 shadow-none">
                  <Button
                    variant={viewMode === "list" ? "default" : "ghost"}
                    size="sm"
                    onClick={() => setViewMode("list")}
                    aria-label="List view"
                    className={`h-9 w-9 rounded-md transition-colors ${
                      viewMode === "list"
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:bg-background/70"
                    }`}
                  >
                    <List className="h-5 w-5" />
                  </Button>
                  <Button
                    variant={viewMode === "grid" ? "default" : "ghost"}
                    size="sm"
                    onClick={() => setViewMode("grid")}
                    aria-label="Grid view"
                    className={`h-9 w-9 rounded-md transition-colors ${
                      viewMode === "grid"
                        ? "bg-background text-foreground shadow-sm"
                        : "text-muted-foreground hover:bg-background/70"
                    }`}
                  >
                    <Grid3X3 className="h-5 w-5" />
                  </Button>
                </div>
              </div>
            </div>
          </CardHeader>
        </div>

        {/* সার্চ এবং ফিল্টার */}
        <div className="sticky top-16 z-20 flex flex-col gap-3 border-b border-border/70 bg-card/95 px-4 py-4 backdrop-blur sm:flex-row sm:items-center sm:px-6">
          <div className="relative flex-1 w-full">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Search tasks by name, category, asset, or completion link..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="h-10 rounded-lg border-border bg-background pl-9 text-sm shadow-none placeholder:text-muted-foreground"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="h-10 w-[150px] rounded-lg border-border bg-background text-sm shadow-none">
                <SelectValue placeholder="All Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Status</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="in_progress">In Progress</SelectItem>
                <SelectItem value="completed">Completed</SelectItem>
                <SelectItem value="overdue">Overdue</SelectItem>
                <SelectItem value="reassigned">Reassigned</SelectItem>
                <SelectItem value="qc_approved">QC Approved</SelectItem>
              </SelectContent>
            </Select>

            <Select value={priorityFilter} onValueChange={setPriorityFilter}>
              <SelectTrigger className="h-10 w-[150px] rounded-lg border-border bg-background text-sm shadow-none">
                <SelectValue placeholder="All Priorities" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Priorities</SelectItem>
                <SelectItem value="urgent">Urgent</SelectItem>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="low">Low</SelectItem>
              </SelectContent>
            </Select>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-10 rounded-lg px-3 text-muted-foreground"
              disabled={!searchTerm && statusFilter === "all" && priorityFilter === "all"}
              onClick={() => {
                setSearchTerm("");
                setStatusFilter("all");
                setPriorityFilter("all");
              }}
            >
              <X className="mr-1.5 h-4 w-4" />Clear filters
            </Button>
          </div>
        </div>

        <CardContent className="max-w-full overflow-x-hidden p-4 sm:p-6">
          {/* তারিখ ভিত্তিক ট্যাব */}
          <Tabs
            value={activeTab}
            onValueChange={handleTabChange}
            className="w-full mb-8"
          >
            <TabsList className="grid h-auto w-full grid-cols-2 gap-1 rounded-lg border border-border bg-muted/40 p-1 sm:grid-cols-3 xl:grid-cols-6">
              <TabsTrigger
                value="today"
                className="flex items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm"
              >
                <Clock className="h-4 w-4" />
                Today
                {taskGroups.today.length > 0 && (
                  <Badge
                    variant="secondary"
                    className="ml-1 bg-white text-violet-600 dark:bg-card dark:text-violet-400"
                  >
                    {taskGroups.today.length}
                  </Badge>
                )}
              </TabsTrigger>

              <TabsTrigger
                value="tomorrow"
                className="flex items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm"
              >
                <Calendar className="h-4 w-4" />
                Tomorrow
                {taskGroups.tomorrow.length > 0 && (
                  <Badge
                    variant="secondary"
                    className="ml-1 bg-white text-violet-600 dark:bg-card dark:text-violet-400"
                  >
                    {taskGroups.tomorrow.length}
                  </Badge>
                )}
              </TabsTrigger>

              <TabsTrigger
                value="upcoming"
                className="flex items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm"
              >
                <Calendar className="h-4 w-4" />
                Upcoming
                {taskGroups.upcoming.length > 0 && (
                  <Badge
                    variant="secondary"
                    className="ml-1 bg-white text-violet-600 dark:bg-card dark:text-violet-400"
                  >
                    {taskGroups.upcoming.length}
                  </Badge>
                )}
              </TabsTrigger>

              <TabsTrigger
                value="overdue"
                className="flex items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm"
              >
                <CheckCircle className="h-4 w-4" />
                Overdue
                {taskGroups.overdue.length > 0 && (
                  <Badge
                    variant="secondary"
                    className="ml-1 bg-red-600 text-white"
                  >
                    {taskGroups.overdue.length}
                  </Badge>
                )}
              </TabsTrigger>

              <TabsTrigger
                value="reassigned"
                className="flex items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm"
              >
                <CheckCircle className="h-4 w-4" />
                Reassigned
                {reassignedTasks.length > 0 && (
                  <Badge
                    variant="secondary"
                    className="ml-1 bg-white text-violet-600 dark:bg-card dark:text-violet-400"
                  >
                    {reassignedTasks.length}
                  </Badge>
                )}
              </TabsTrigger>

              <TabsTrigger
                value="completed"
                className="flex items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm"
              >
                <CheckCircle className="h-4 w-4" />
                Completed
                {allCompletedTasks.length > 0 && (
                  <Badge
                    variant="secondary"
                    className="ml-1 bg-white text-violet-600 dark:bg-card dark:text-violet-400"
                  >
                    {allCompletedTasks.length}
                  </Badge>
                )}
              </TabsTrigger>
            </TabsList>

            {/** ✅ Tabs content stays same, renderer moved */}
            {(
              [
                "today",
                "tomorrow",
                "upcoming",
                "reassigned",
                "completed",
                "overdue",
                "qc_approved",
              ] as const
            ).map((tab) => (
              <TabsContent key={tab} value={tab} className="mt-4">
                <div ref={activeTab === tab ? taskListHeaderRef : undefined} className="mb-4 scroll-mt-28">
                  <h3 className="mb-1 text-lg font-semibold tracking-tight text-foreground sm:text-xl">
                    {tab === "today" &&
                      `Today's Tasks - ${formatDate(new Date())}`}
                    {tab === "tomorrow" &&
                      `Tomorrow's Tasks - ${formatDate(
                        new Date(new Date().setDate(new Date().getDate() + 1))
                      )}`}
                    {tab === "upcoming" && "Upcoming Tasks"}
                    {tab === "reassigned" && "Reassigned Tasks"}
                    {tab === "completed" && "Completed Tasks"}
                    {tab === "qc_approved" && "QC Approved Tasks"}
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    {tab === "today" && "Tasks due for today"}
                    {tab === "tomorrow" && "Tasks scheduled for tomorrow"}
                    {tab === "upcoming" && "Tasks scheduled for future dates"}
                    {tab === "reassigned" &&
                      "Tasks that have been reassigned and need your attention"}
                    {tab === "completed" &&
                      "Tasks that have been completed or QC approved"}
                    {tab === "qc_approved" &&
                      "Tasks that have been QC approved"}
                  </p>
                </div>

                <div className="mb-3">{renderPagination()}</div>

                <TaskViews
                  tab={tab}
                  currentTasks={paginatedTasks}
                  viewMode={viewMode}
                  tasks={tasks}
                  overdueCount={overdueCount}
                  activeTab={activeTab}
                  // needed logic/handlers
                  timerState={timerState}
                  pausedTimer={pausedTimer}
                  handleStartTimer={handleStartTimer}
                  handlePauseTimer={handlePauseTimer}
                  onRequestComplete={onRequestComplete}
                  isTaskDisabled={isTaskDisabled}
                  isLocked={isLocked}
                  canReveal={canReveal}
                  isReassignedLike={isReassignedLike}
                  showReassignNote={showReassignNote}
                  hideAssetSection={hideAssetSection}
                  getDisplayUrl={getDisplayUrl}
                  // copy / reveal stuff
                  copied={copied}
                  handleCopy={handleCopy}
                  mask={mask}
                  isPasswordVisible={isPasswordVisible}
                  togglePassword={togglePassword}
                  // badges / timer formatting
                  getStatusBadge={getStatusBadge}
                  getPriorityBadge={getPriorityBadge}
                  formatTimerDisplay={formatTimerDisplay}
                  // modal control
                  setTaskToComplete={setTaskToComplete}
                  setIsCompletionConfirmOpen={setIsCompletionConfirmOpen}
                  focusTaskId={focusTaskId ?? undefined}
                />

                <div className="mt-3">{renderPagination()}</div>
              </TabsContent>
            ))}
          </Tabs>

          {/* টাস্ক কাউন্টার */}
        </CardContent>
      </Card>

      <ReassignNoteModal
        isOpen={isReassignNoteModalOpen}
        onClose={() => setIsReassignNoteModalOpen(false)}
        note={selectedReassignNote}
      />
    </div>
  );
}
