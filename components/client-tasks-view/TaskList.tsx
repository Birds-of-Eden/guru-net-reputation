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

export default function TaskList({
  clientName,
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
  const PAGE_SIZE = 50;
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
  }, [statusFilter, searchTerm, priorityFilter]);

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
  const totalPages = Math.ceil(sortedTasks.length / PAGE_SIZE);
  const currentPage = Math.min(
    pageByTab[activeTab] ?? 1,
    Math.max(totalPages, 1),
  );
  const paginatedTasks = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return sortedTasks.slice(start, start + PAGE_SIZE);
  }, [sortedTasks, currentPage]);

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

  return (
    <div className="w-full overflow-x-hidden">
      <Card className="border-0 shadow-2xl bg-white dark:bg-gray-900 overflow-hidden">
        <div className="bg-linear-to-br from-violet-50 via-purple-50 to-pink-50 dark:from-violet-900/20 dark:via-purple-900/20 dark:to-pink-900/20 border-b border-violet-100 dark:border-violet-800/50">
          <CardHeader className="pb-8">
            <div className="grid grid-cols-1 md:grid-cols-5 gap-6 items-center w-full">
              <div className="col-span-2 flex items-center space-x-4 min-w-0">
                <div className="p-4 bg-linear-to-br from-violet-600 via-purple-600 to-pink-600 rounded-2xl shadow-xl">
                  <Calendar className="h-8 w-8 text-white" />
                </div>
                <div>
                  <CardTitle className="text-3xl font-bold bg-linear-to-r from-violet-900 via-purple-900 to-pink-900 dark:from-violet-100 dark:via-purple-100 dark:to-pink-100 bg-clip-text text-transparent">
                    Task Management
                  </CardTitle>
                  <CardDescription className="text-gray-700 dark:text-gray-300 text-lg mt-1 font-medium">
                    Managing tasks for{" "}
                    <span className="font-bold text-violet-700 dark:text-violet-400">
                      {clientName}
                    </span>
                  </CardDescription>
                </div>
              </div>

              <div className="col-span-3 flex justify-end">
                <div className="flex items-center bg-linear-to-r from-violet-50 to-purple-50 dark:from-violet-900/30 dark:to-purple-900/30 border-2 border-violet-200 dark:border-violet-700 rounded-2xl p-2 shadow-lg">
                  <Button
                    variant={viewMode === "list" ? "default" : "ghost"}
                    size="sm"
                    onClick={() => setViewMode("list")}
                    className={`rounded-xl h-12 w-12 transition-all duration-300 ${
                      viewMode === "list"
                        ? "bg-linear-to-r from-violet-600 via-purple-600 to-pink-600 text-white shadow-lg"
                        : "text-violet-600 hover:bg-violet-100 dark:hover:bg-violet-800/50 dark:text-violet-400"
                    }`}
                  >
                    <List className="h-5 w-5" />
                  </Button>
                  <Button
                    variant={viewMode === "grid" ? "default" : "ghost"}
                    size="sm"
                    onClick={() => setViewMode("grid")}
                    className={`rounded-xl h-12 w-12 transition-all duration-300 ${
                      viewMode === "grid"
                        ? "bg-linear-to-r from-violet-600 via-purple-600 to-pink-600 text-white shadow-lg"
                        : "text-violet-600 hover:bg-violet-100 dark:hover:bg-violet-800/50 dark:text-violet-400"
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
        <div className="flex flex-col xl:flex-row mt-5 gap-6 mb-8 items-start px-3 sm:px-8">
          <div className="relative flex-1 w-full">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-violet-400 h-5 w-5" />
            <Input
              placeholder="Search tasks by name, category, asset, or completion link..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-12 h-14 border-2 border-violet-200 dark:border-violet-700 bg-linear-to-r from-violet-50 to-purple-50 dark:from-violet-900/20 dark:to-purple-900/20 text-gray-900 dark:text-gray-50 rounded-2xl focus:ring-4 focus:ring-violet-500/20 focus:border-violet-500 text-base shadow-lg transition-all duration-300 placeholder:text-violet-400"
            />
          </div>

          <div className="flex flex-col lg:flex-row gap-4 w-full xl:w-auto">
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-full lg:w-[200px] h-14 border-2 border-blue-200 dark:border-blue-700 bg-linear-to-r from-blue-50 to-cyan-50 dark:from-blue-900/20 dark:to-cyan-900/20 rounded-2xl text-base shadow-lg font-medium">
                <SelectValue placeholder="All Status" />
              </SelectTrigger>
              <SelectContent className="rounded-2xl border-2 border-blue-200 dark:border-blue-700 shadow-2xl">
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
              <SelectTrigger className="w-full lg:w-[200px] h-14 border-2 border-emerald-200 dark:border-emerald-700 bg-linear-to-r from-emerald-50 to-teal-50 dark:from-emerald-900/20 dark:to-teal-900/20 rounded-2xl text-base shadow-lg font-medium">
                <SelectValue placeholder="All Priorities" />
              </SelectTrigger>
              <SelectContent className="rounded-2xl border-2 border-emerald-200 dark:border-emerald-700 shadow-2xl">
                <SelectItem value="all">All Priorities</SelectItem>
                <SelectItem value="urgent">Urgent</SelectItem>
                <SelectItem value="high">High</SelectItem>
                <SelectItem value="medium">Medium</SelectItem>
                <SelectItem value="low">Low</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <CardContent className="p-8 max-w-full overflow-x-hidden">
          {/* তারিখ ভিত্তিক ট্যাব */}
          <Tabs
            value={activeTab}
            onValueChange={handleTabChange}
            className="w-full mb-8"
          >
            <TabsList className="grid h-auto w-full grid-cols-2 sm:grid-cols-3 xl:h-14 xl:grid-cols-6 bg-linear-to-r from-violet-50 to-purple-50 dark:from-violet-900/20 dark:to-purple-900/20 border-2 border-violet-200 dark:border-violet-700 rounded-2xl p-1">
              <TabsTrigger
                value="today"
                className="flex items-center gap-2 rounded-xl text-base font-semibold data-[state=active]:bg-linear-to-r data-[state=active]:from-violet-600 data-[state=active]:via-purple-600 data-[state=active]:to-pink-600 data-[state=active]:text-white transition-all duration-300"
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
                className="flex items-center gap-2 rounded-xl text-base font-semibold data-[state=active]:bg-linear-to-r data-[state=active]:from-violet-600 data-[state=active]:via-purple-600 data-[state=active]:to-pink-600 data-[state=active]:text-white transition-all duration-300"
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
                className="flex items-center gap-2 rounded-xl text-base font-semibold data-[state=active]:bg-linear-to-r data-[state=active]:from-violet-600 data-[state=active]:via-purple-600 data-[state=active]:to-pink-600 data-[state=active]:text-white transition-all duration-300"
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
                className="flex items-center gap-2 rounded-xl text-base font-semibold data-[state=active]:bg-linear-to-r data-[state=active]:from-red-600 data-[state=active]:via-red-600 data-[state=active]:to-red-600 data-[state=active]:text-white transition-all duration-300"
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
                className="flex items-center gap-2 rounded-xl text-base font-semibold data-[state=active]:bg-linear-to-r data-[state=active]:from-violet-600 data-[state=active]:via-purple-600 data-[state=active]:to-pink-600 data-[state=active]:text-white transition-all duration-300"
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
                className="flex items-center gap-2 rounded-xl text-base font-semibold data-[state=active]:bg-linear-to-r data-[state=active]:from-violet-600 data-[state=active]:via-purple-600 data-[state=active]:to-pink-600 data-[state=active]:text-white transition-all duration-300"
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
              <TabsContent key={tab} value={tab} className="mt-6">
                <div className="mb-6">
                  <h3 className="text-2xl font-bold text-gray-900 dark:text-gray-100 mb-2">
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
                  <p className="text-gray-600 dark:text-gray-400">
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
                  disableVirtualization={Boolean(focusTaskId)}
                  focusTaskId={focusTaskId ?? undefined}
                />

                {/* Pagination UI */}
                {totalPages > 1 && (
                  <div className="flex justify-center gap-2 mt-8">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={currentPage === 1}
                      onClick={() =>
                        setPageByTab((prev) => ({
                          ...prev,
                          [activeTab]: currentPage - 1,
                        }))
                      }
                    >
                      Previous
                    </Button>
                    {Array.from({ length: totalPages }).map((_, i) => {
                      const p = i + 1;
                      return (
                        <Button
                          key={p}
                          size="sm"
                          variant={p === currentPage ? "default" : "outline"}
                          onClick={() =>
                            setPageByTab((prev) => ({
                              ...prev,
                              [activeTab]: p,
                            }))
                          }
                        >
                          {p}
                        </Button>
                      );
                    })}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={currentPage === totalPages}
                      onClick={() =>
                        setPageByTab((prev) => ({
                          ...prev,
                          [activeTab]: currentPage + 1,
                        }))
                      }
                    >
                      Next
                    </Button>
                  </div>
                )}
              </TabsContent>
            ))}
          </Tabs>

          {/* টাস্ক কাউন্টার */}
          {/* Task counter */}
          {sortedTasks.length > 0 && (
            <div className="max-w-full flex flex-col lg:flex-row items-start lg:items-center justify-between pt-8 mt-8 border-t-2 border-gradient-to-r from-violet-200 to-purple-200 dark:from-violet-800 dark:to-purple-800 gap-6">
              <div className="flex items-center gap-6">
                <div className="flex items-center gap-2 bg-linear-to-r from-violet-50 to-purple-50 dark:from-violet-900/30 dark:to-purple-900/30 px-4 py-3 rounded-2xl border-2 border-violet-200 dark:border-violet-700 shadow-lg">
                  <p className="text-lg font-bold text-gray-700 dark:text-gray-300">
                    Showing{" "}
                    <span className="text-violet-700 dark:text-violet-400 text-xl">
                      {sortedTasks.length === 0
                        ? 0
                        : (currentPage - 1) * PAGE_SIZE + 1}
                    </span>{" "}
                    –{" "}
                    <span className="text-violet-700 dark:text-violet-400 text-xl">
                      {Math.min(currentPage * PAGE_SIZE, sortedTasks.length)}
                    </span>{" "}
                    of{" "}
                    <span className="text-gray-900 dark:text-gray-50 text-xl">
                      {sortedTasks.length}
                    </span>{" "}
                    tasks
                  </p>
                </div>
              </div>
            </div>
          )}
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
