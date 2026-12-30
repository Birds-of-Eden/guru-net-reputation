"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { activePause, noteLength, type TimerRecord } from "@/lib/task-pause";

const date = (at: string) => new Date(at).toLocaleString();

export function PauseReview({ taskId, records, paused, canReview, resumeRequired, approvalRequired, onApproved, summary, expanded }: {
  summary?: React.ReactNode;
  expanded?: boolean;
  onApproved?: (entry: TimerRecord) => void;
  resumeRequired?: boolean;
  approvalRequired?: boolean;
  canReview?: boolean;
  taskId: string;
  records: TimerRecord[];
  paused: boolean;
}) {
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<TimerRecord>();
  const history = records.filter(r => r?.reason && !["__START__", "__RESUME__"].includes(r.reason));
  if (!history.length) return null;
  const current = paused ? activePause(records) : undefined;
  const updated = current && saved?.timestamp === current.timestamp ? saved : undefined;
  const reviewingResume = !!current?.resumeRequest;
  const pending = current && (reviewingResume
    ? !current.resumeRequest?.approval && !updated?.resumeRequest?.approval
    : !current.approval && !updated?.approval);
  const kind = reviewingResume ? "resume" : "pause";
  const count = noteLength(note);

  async function approve() {
    if (!pending || !current || saving || count < 250) return;
    setSaving(true);
    try {
      const response = await fetch(`/api/tasks/${taskId}/pause`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: reviewingResume ? "approveResume" : "approve", pauseId: current.id ?? current.timestamp, note }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message);
      setSaved(data.pauseReasons.at(-1));
      onApproved?.(data.pauseReasons.at(-1));
      setNote("");
      toast.success(reviewingResume ? "Resume approved" : "Pause approved");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save approval");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={summary ? "text-sm" : "mt-3 space-y-2 cursor-default text-xs"} onClick={e => e.stopPropagation()}>
      {history.reverse().map((entry, index) => {
        const local = entry === current ? updated : undefined;
        const approval = entry.approval ?? local?.approval;
        const resume = entry.resumeRequest;
        const resumeApproval = resume?.approval ?? local?.resumeRequest?.approval;
        return (
          <details key={entry.id ?? entry.timestamp} open={index === 0 && (expanded ?? paused)}
            className={summary ? "group" : "rounded-lg border border-orange-200 bg-orange-50/70 p-3 dark:bg-orange-950/30 dark:border-orange-900"}>
            {summary ? <summary className="cursor-pointer list-none rounded-xl focus-visible:ring-2 focus-visible:ring-blue-500 [&::-webkit-details-marker]:hidden">{summary}</summary> : (
            <summary className="cursor-pointer font-semibold break-words">
              {entry.reason.replace("__AUTO_PAUSE__", "Auto pause ")}
              {entry === current && (
                <span className="mt-1 block text-orange-800 dark:text-orange-300">
                  {resumeApproval ? "Resume approved" : resumeRequired && resume ? "Resume approval needed"
                    : approvalRequired && !approval ? "Pause approval needed" : resumeRequired ? "Awaiting resume request" : approval ? "Pause approved" : "No approval required"}
                </span>
              )}
            </summary>)}
            <div className={summary ? "space-y-3 border-t px-4 py-4" : "mt-2 space-y-2"}>
              <p>{entry.agentName || entry.pausedBy} paused at {date(entry.timestamp)}</p>
              {entry.agentNote && <p className="whitespace-pre-wrap break-words"><strong>Agent note</strong> {entry.agentNote}</p>}
              {approval && (
                <details>
                  <summary className="cursor-pointer">Pause approved by {approval.name} at {date(approval.at)}</summary>
                  <p className="whitespace-pre-wrap break-words">{approval.note}</p>
                </details>
              )}
              {resume && <p>Resume requested at {date(resume.at)}</p>}
              {resumeApproval && (
                <details>
                  <summary className="cursor-pointer">Resume approved by {resumeApproval.name} at {date(resumeApproval.at)}</summary>
                  <p className="whitespace-pre-wrap break-words">{resumeApproval.note}</p>
                </details>
              )}
              {entry.resumedAt && <p>Resumed at {date(entry.resumedAt)}</p>}
              {entry === current && canReview && pending && (
                <>
                  <label className="block">{reviewingResume ? "Resume" : "Pause"} approval note (minimum 250 characters)
                    <textarea className="mt-1 w-full rounded-md border bg-background p-2" rows={5}
                      value={note} onChange={e => setNote(e.target.value)} disabled={saving} />
                  </label>
                  <div className="flex items-center justify-between">
                    <span>{count} / 250</span>
                    <Button size="sm" disabled={saving || count < 250} onClick={approve}>
                      {saving ? "Saving..." : `Approve ${kind}`}
                    </Button>
                  </div>
                </>
              )}
            </div>
          </details>
        );
      })}
    </div>
  );
}
