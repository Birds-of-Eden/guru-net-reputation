"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { CheckCircle, Loader } from "lucide-react";
import { PostingTaskGenerator, type PostingPreview } from "./posting-task-generator";

interface Props {
  qcTaskId: string;
  assetName: string;
  clientName: string;
}

export function PostingTaskStatus({ qcTaskId, assetName, clientName }: Props) {
  const [data, setData] = useState<{ preview: PostingPreview; message: string } | null>(null);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  const endpoint = `/api/tasks/${qcTaskId}/trigger-posting`;

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError("");
    fetch(endpoint, { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        const result = await response.json();
        if (controller.signal.aborted) return;
        if ([403, 404, 409].includes(response.status)) return setError("denied");
        if (!response.ok) throw new Error(result.message);
        setData(result);
      })
      .catch(err => {
        if (!controller.signal.aborted) setError(err.message || "Unable to load posting tasks");
      });
    return () => controller.abort();
  }, [endpoint, refreshKey]);

  const refresh = () => setRefreshKey(key => key + 1);
  if (error === "denied") return null;
  if (error) return (
    <div className="text-xs text-destructive">
      {error} <Button variant="link" size="sm" onClick={refresh}>Retry</Button>
    </div>
  );
  if (!data) return <Loader className="size-4 animate-spin" aria-label="Loading posting tasks" />;

  const { existing, tasks, category, requiredFrequency, postingCycle } = data.preview;
  if (!existing.length && !tasks.length) return null;
  const done = existing.filter(t => ["completed", "qc_approved", "data_entered"].includes(t.status)).length;
  return (
    <div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-xs">
      {existing.length > 0 && (
        <details>
          <summary className="cursor-pointer font-semibold text-green-700 dark:text-green-400">
            <CheckCircle className="mr-1 inline size-4" />
            {category} · Already created ({existing.length}) · {done} completed
          </summary>
          <ul className="mt-2 max-h-32 overflow-y-auto">
            {existing.map(task => (
              <li key={task.id} className="flex justify-between gap-2 py-1">
                {task.name} <span className="capitalize">{task.status.replace(/_/g, " ")}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {!existing.length && tasks.length > 0 && (
        <>
          <p>{category} · {postingCycle} · {requiredFrequency} per active month</p>
          <p>{tasks.length} remaining · Package months {tasks[0].month}–{tasks[tasks.length - 1].month}</p>
          <PostingTaskGenerator endpoint={endpoint} assetName={assetName} clientName={clientName}
            preview={data.preview} onSuccess={refresh} />
        </>
      )}
    </div>
  );
}
