// app/components/client-tasks-view/TaskTimer.tsx
////lint Fixed
"use client";

import useSWR from "swr";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Timer, Play, Pause, CheckCircle, RotateCcw } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Task, TimerState } from "../client-tasks-view/client-tasks-view";
import { toast } from "sonner";

const PAUSE_REASONS = [
  { id: "rest", label: "Rest Break" },
  { id: "gmailbanned", label: "Mail Banned" },
  { id: "siteBanned", label: "Site Banned" },
  { id: "meal", label: "Meal Break" },
  { id: "health", label: "Health Break" },
  { id: "bathroom", label: "Bathroom Break" },
  { id: "stress", label: "Stress Relief" },
  { id: "personal", label: "Personal Emergency" },
  { id: "productivity", label: "Productivity Break" },
  { id: "others", label: "Others" },
];

export default function TaskTimer({
  task,
  timerState,
  pausedTimer, // 👈 new
  pausedTimers = [],
  onStartTimer,
  onPauseTimer,
  onRequestComplete,
  formatTimerDisplay,
}: {
  task: Task;
  timerState: TimerState | null;
  pausedTimer: TimerState | null; // 👈 new
  pausedTimers?: TimerState[];
  onStartTimer: (taskId: string) => void;
  onPauseTimer: (taskId: string, pausedAt?: number, patch?: Partial<Task>) => void;
  onRequestComplete: (task: Task) => void;
  formatTimerDisplay: (seconds: number) => string;
}) {
  const [isPauseModalOpen, setIsPauseModalOpen] = useState(false);
  const [pauseNote, setPauseNote] = useState("");
  const [selectedReason, setSelectedReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const { data: capacity, isLoading: checking, mutate: refreshCapacity } = useSWR(
    isPauseModalOpen ? `/api/tasks/${task.id}/pause` : null,
    async url => {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok && response.status !== 403) throw new Error("Cannot check pause limit");
      return response.json() as Promise<{ limit?: number | null; used?: number; message?: string }>;
    },
    { dedupingInterval: 0, shouldRetryOnError: false },
  );
  const blocked = capacity?.message || (capacity?.limit === 0 ? "Pausing is disabled for your role."
    : capacity?.limit != null && (capacity.used ?? 0) >= capacity.limit
      ? `Pause limit reached for this client (${capacity.used ?? 0}/${capacity.limit}). Resume a paused task before starting another task.`
      : "");

  if (!task.idealDurationMinutes) {
    return (
      <div className="text-xs text-gray-400 dark:text-gray-500 flex items-center gap-1">
        <Timer className="h-3 w-3" />
        No timer set
      </div>
    );
  }

  const isActive = timerState?.taskId === task.id;
  const isRunning = isActive && timerState?.isRunning;
  const taskPausedTimer = pausedTimers.find((timer) => timer.taskId === task.id) ??
    (pausedTimer?.taskId === task.id ? pausedTimer : null);

  // 👇 recognize paused snapshot even when not active
  const isPausedHere =
    !isRunning && taskPausedTimer !== null && !taskPausedTimer.isRunning;
  const last = task.pauseReasons?.at(-1);
  const paused = task.status === "paused";
  const needsApproval = paused && task.resumeApprovalRequired === true;
  const waiting = paused && task.approvalRequired && !last?.approval ? "Waiting for pause approval"
    : needsApproval && last?.resumeRequest && !last.resumeRequest.approval ? "Waiting for resume approval" : "";
  const requestResume = !waiting && needsApproval && !last?.resumeRequest;
  const latestPauseReason = isPausedHere
    ? [...(task.pauseReasons ?? [])]
        .filter((entry) => entry?.reason && !["__START__", "__RESUME__"].includes(entry.reason))
        .sort((a, b) => new Date(b.timestamp ?? 0).getTime() - new Date(a.timestamp ?? 0).getTime())[0]
        ?.reason ?? null
    : null;
  const pauseReasonLabel = latestPauseReason?.startsWith("__AUTO_PAUSE__")
    ? latestPauseReason.includes("OFFLINE")
      ? "Network disconnected"
      : latestPauseReason.includes("UNLOAD")
        ? "Browser closed or refreshed"
        : "Timer paused automatically"
    : latestPauseReason;

  const total = (task.idealDurationMinutes ?? 0) * 60;

  const remainingSeconds = isActive
    ? timerState!.remainingSeconds
    : isPausedHere
    ? taskPausedTimer!.remainingSeconds
    : total;

  const progress =
    ((isActive
      ? (timerState!.totalSeconds || total) - timerState!.remainingSeconds
      : isPausedHere
      ? (taskPausedTimer!.totalSeconds || total) - taskPausedTimer!.remainingSeconds
      : 0) /
      (isActive
        ? timerState!.totalSeconds || total
        : isPausedHere
        ? taskPausedTimer!.totalSeconds || total
        : total)) *
    100;

  const elapsedSeconds = isActive
    ? Math.max(
        0,
        (timerState!.totalSeconds || total) - timerState!.remainingSeconds
      )
    : isPausedHere
    ? Math.max(
        0,
        (taskPausedTimer!.totalSeconds || total) - taskPausedTimer!.remainingSeconds
      )
    : 0;

  const handlePauseClick = () => {
    setIsPauseModalOpen(true);
  };

  const handlePauseConfirm = async () => {
    if (!selectedReason || !pauseNote.trim()) return;

    setIsSubmitting(true);
    try {
      const pauseTimestamp = new Date().toISOString();
      const response = await fetch(`/api/tasks/${task.id}/pause`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          reason:
            PAUSE_REASONS.find((r) => r.id === selectedReason)?.label ||
            selectedReason,
          note: pauseNote.trim(),
          timestamp: pauseTimestamp,
        }),
      });

      if (response.ok) {
        const parsedPausedAt = new Date(pauseTimestamp).getTime();
        const pausedAtMs = Number.isFinite(parsedPausedAt)
          ? parsedPausedAt
          : Date.now();
        onPauseTimer(task.id, pausedAtMs, await response.json());
        setIsPauseModalOpen(false);
        setSelectedReason("");
        setPauseNote("");
      } else {
        const error = await response.json().catch(() => null);
        void refreshCapacity();
        toast.error(error?.message || "Failed to pause task.");
      }
    } catch (error) {
      console.error("Error pausing task:", error);
      toast.error(`Error pausing task: ${error instanceof Error ? error.message : 'Unknown error'}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const isOvertime = remainingSeconds <= 0;
  const displayTime = Math.abs(remainingSeconds);

  const isCompleted =
    task.status === "completed" || task.status === "qc_approved";

  const getActualColor = () => {
    if (!task.idealDurationMinutes || task.actualDurationMinutes == null)
      return "";
    const actual = task.actualDurationMinutes;
    const ideal = task.idealDurationMinutes;
    if (actual <= ideal * 0.67) return "text-teal-700 dark:text-emerald-400";
    if (actual <= ideal) return "text-amber-600 dark:text-amber-400";
    return "text-red-600 dark:text-red-400";
  };

  return (
    <div className="flex w-full flex-col items-center justify-center gap-2 text-center">
      <div className="flex w-full flex-col items-center gap-1.5">
        <div
          className={`text-sm font-mono font-bold px-2 py-1 rounded-md ${
            isOvertime
              ? "text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30"
              : isRunning
              ? "text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/30"
              : "text-gray-700 dark:text-gray-300 bg-gray-50 dark:bg-gray-800"
          }`}
        >
          {isOvertime && "+"}
          {formatTimerDisplay(displayTime)}
        </div>

        {isRunning && (
          <>
            <div className="h-1.5 w-20 overflow-hidden rounded-full bg-muted">
              <div
                className={`h-full transition-all duration-1000 ${
                  isOvertime
                    ? "bg-linear-to-r from-red-500 to-red-600"
                    : "bg-linear-to-r from-blue-500 to-blue-600"
                }`}
                style={{ width: `${Math.min(progress, 100)}%` }}
              />
            </div>
            <div className="mt-0.5 text-center text-xs font-medium leading-4 text-muted-foreground">
              Elapsed: {formatTimerDisplay(elapsedSeconds)}
            </div>
          </>
        )}

        {isCompleted && typeof task.actualDurationMinutes === "number" && (
          <div className={`text-[13px] font-medium mt-1 ${getActualColor()}`}>
            Duration: {task.actualDurationMinutes} min
          </div>
        )}

        {isPausedHere && !isRunning && (
          <div className="flex max-w-36 flex-col items-center text-center text-[11px] leading-tight text-amber-600 dark:text-amber-400">
            <span className="font-semibold">PAUSED</span>
            {pauseReasonLabel && <span className="mt-0.5 break-words">{pauseReasonLabel}</span>}
          </div>
        )}
      </div>

      <div className="flex w-full items-center justify-center gap-2 border-t border-border/70 pt-2">
        {waiting ? (
          <span className="text-xs text-orange-600">{waiting}</span>
        ) : !isRunning ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onStartTimer(task.id)}
            className={paused ? "h-auto px-2 py-1 text-xs text-green-700 dark:text-green-400" : "h-8 w-8 rounded-md p-0 hover:bg-green-100 dark:hover:bg-green-900/30"}
            disabled={
              task.status === "completed" ||
              task.status === "cancelled" ||
              // 🚫 another task running
              (timerState?.isRunning && timerState.taskId !== task.id)
            }
            title={requestResume ? "Request resume" : paused ? "Resume timer" : "Start timer"}
          >
            {paused ? (requestResume ? "Request resume" : "Resume") : <Play className="h-4 w-4 text-green-600 dark:text-green-400" />}
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            onClick={handlePauseClick}
            className="h-8 w-8 rounded-md p-0 hover:bg-orange-100 dark:hover:bg-orange-900/30"
            title="Pause timer"
          >
            <Pause className="h-4 w-4 text-orange-600 dark:text-orange-400" />
          </Button>
        )}

        {isRunning && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onRequestComplete(task)}
            className="h-8 w-8 rounded-md p-0 hover:bg-emerald-100 dark:hover:bg-emerald-900/30"
            title="Complete task"
          >
            <CheckCircle className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          </Button>
        )}
      </div>

      <Dialog open={isPauseModalOpen} onOpenChange={setIsPauseModalOpen}>
        <DialogContent className="sm:max-w-[520px] p-0 overflow-hidden rounded-2xl border border-slate-200/70 dark:border-slate-800/60 shadow-2xl">
          {/* Header */}
          <DialogHeader className="px-6 py-5 bg-linear-to-r from-amber-50 to-orange-50 dark:from-orange-900/20 dark:to-amber-900/10 border-b border-amber-100/70 dark:border-amber-900/40">
            <DialogTitle className="text-lg font-bold text-slate-900 dark:text-slate-100">
              Pause Task
            </DialogTitle>
            <DialogDescription className="text-sm text-slate-600 dark:text-slate-300">
              {capacity?.limit > 0 && <span className="block">{capacity.used ?? 0} of {capacity.limit} tasks paused for this client.</span>}
              {blocked || "Choose a reason and add a pause note."}
            </DialogDescription>
          </DialogHeader>

          {/* Body */}
          <div className="px-6 py-5">
            <div className="grid gap-4">
              <div className="grid grid-cols-12 items-center gap-3">
                <Label
                  htmlFor="pause-reason"
                  className="col-span-4 md:col-span-3 text-right text-xs font-semibold text-slate-600 dark:text-slate-300"
                >
                  Reason
                </Label>

                <div className="col-span-8 md:col-span-9">
                  <Select
                    value={selectedReason}
                    onValueChange={setSelectedReason}
                    disabled={isSubmitting}
                  >
                    <SelectTrigger
                      id="pause-reason"
                      className="w-full h-10 rounded-xl border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-slate-900/50
                           focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-0"
                    >
                      <SelectValue placeholder="Select a reason" />
                    </SelectTrigger>
                    <SelectContent className="rounded-xl border-slate-200 dark:border-slate-700 shadow-lg">
                      {PAUSE_REASONS.map((reason) => (
                        <SelectItem
                          key={reason.id}
                          value={reason.id}
                          className="cursor-pointer"
                        >
                          {reason.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <label className="grid gap-2 text-sm font-medium">
                Pause note (required)
                <textarea rows={3} required disabled={isSubmitting} value={pauseNote}
                  onChange={event => setPauseNote(event.target.value)}
                  placeholder="Explain why you need to pause this task."
                  className="w-full rounded-lg border bg-background p-3 text-sm font-normal" />
              </label>
            </div>
          </div>

          {/* Footer */}
          <DialogFooter className="px-6 py-4 bg-slate-50/70 dark:bg-slate-900/40 border-t border-slate-200/70 dark:border-slate-800/60">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsPauseModalOpen(false)}
              disabled={isSubmitting}
              className="rounded-xl border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Cancel
            </Button>

            <Button
              type="button"
              onClick={handlePauseConfirm}
              disabled={checking || !!blocked || !selectedReason || !pauseNote.trim() || isSubmitting}
              className="rounded-xl bg-linear-to-r from-orange-600 to-amber-600 hover:from-orange-600 hover:to-amber-600
                   text-white shadow disabled:opacity-60"
            >
              {/* If you imported Loader2, use this block; otherwise keep just the text */}
              {isSubmitting ? (
                <>
                  {/* <Loader2 className="mr-2 h-4 w-4 animate-spin" /> */}
                  Pausing...
                </>
              ) : (
                "Pause Task"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
