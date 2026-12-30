"use client";

import useSWR from "swr";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, Clock3, Pause, Play, RotateCcw, Search } from "lucide-react";
import { approvalReason, type ApprovalFocus, type ApprovalPage } from "@/lib/task-approvals";
import { Button } from "@/components/ui/button";
import { PauseReview } from "./pause-review";

const empty = { q: "", clientName: "", agent: "", reason: "", kind: "", reviewStatus: "" };
const selectStyle = "h-10 w-full min-w-0 truncate rounded-lg border bg-background px-3 text-sm shadow-sm focus-visible:ring-2 focus-visible:ring-blue-500";

function Filter({ label, value, options, change }: {
  label: string; value: string; options: string[]; change: (value: string) => void;
}) {
  return (
    <label className="min-w-0 space-y-1.5">
      <span className="block text-xs font-medium text-muted-foreground">{label}</span>
      <select className={selectStyle} value={value} onChange={e => change(e.target.value)}>
        <option value="">All {label.toLowerCase()}s</option>
        {options.map(option => <option key={option}>{option}</option>)}
      </select>
    </label>
  );
}

export function TaskApprovals({ clientId, onApproved, ...focus }: ApprovalFocus & { clientId?: string; onApproved?: () => void }) {
  const [filters, setFilters] = useState(empty);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(10);
  const [followLink, setFollowLink] = useState(!!focus.focusTaskId);
  const targetRef = useRef<HTMLElement>(null);
  const topRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (search === filters.q) return;
    const timer = setTimeout(() => {
      setPage(1);
      setFollowLink(false);
      setFilters(current => ({ ...current, q: search }));
    }, 300);
    return () => clearTimeout(timer);
  }, [search, filters.q]);

  const params = new URLSearchParams({ approvalsOnly: "1", pageSize: String(size), page: String(page) });
  if (clientId) params.set("clientId", clientId);
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  if (followLink) {
    for (const [key, value] of Object.entries(focus)) if (value) params.set(key, value);
  }
  const { data, error, mutate, isLoading } = useSWR<ApprovalPage>(
    "/api/tasks?" + params,
    async url => {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) throw new Error("Could not load requests");
      return res.json();
    },
    { refreshInterval: 15000, keepPreviousData: true, revalidateOnMount: true }
  );

  const target = followLink && data && data.focusIndex >= 0 ? data.items[data.focusIndex] : undefined;
  const targetKey = target && [target.taskId, target.kind, target.entry.id ?? target.entry.timestamp].join(":");
  useEffect(() => {
    if (!targetKey) return;
    const frame = requestAnimationFrame(() => {
      targetRef.current?.focus({ preventScroll: true });
      targetRef.current?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [targetKey]);

  function change(patch: Partial<typeof empty>) {
    setFollowLink(false);
    setPage(1);
    setFilters(current => ({ ...current, ...patch }));
  }
  function navigate(to: number) {
    setFollowLink(false);
    setPage(to);
    topRef.current?.scrollIntoView({ block: "start" });
  }
  const current = data?.page ?? 1;
  const pages = data?.pages ?? 1;
  const start = (current - 1) * (data?.pageSize ?? size);
  const pending = data?.pending ?? 0;
  const approved = data?.approved ?? 0;
  const numbers = [...new Set([1, current - 1, current, current + 1, pages])].filter(n => n > 0 && n <= pages);
  const active = !!search || Object.values(filters).some(Boolean);

  return (
    <div ref={topRef} className="scroll-mt-20 space-y-4 pt-2">
      <div className="rounded-2xl border bg-muted/30 p-3 sm:p-4">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-3 size-4 text-muted-foreground" />
            <input type="search" aria-label="Search requests" placeholder="Search tasks, clients, agents, reasons or notes"
              className={selectStyle + " pl-9"} value={search} onChange={e => setSearch(e.target.value)} />
          </div>
          <Button variant="ghost" size="sm" disabled={!active} onClick={() => { setSearch(""); change(empty); }}>
            <RotateCcw /> Reset
          </Button>
        </div>
        <div className={"mt-3 grid grid-cols-2 gap-3 " + (clientId ? "md:grid-cols-3" : "md:grid-cols-4")}>
          {!clientId && <Filter label="Client" options={data?.clients ?? []} value={filters.clientName} change={clientName => change({ clientName })} />}
          <Filter label="Agent" options={data?.agents ?? []} value={filters.agent} change={agent => change({ agent })} />
          <Filter label="Reason" options={data?.reasons ?? []} value={filters.reason} change={reason => change({ reason })} />
          <Filter label="Request type" options={["Pause", "Resume"]} value={filters.kind} change={kind => change({ kind })} />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Approval status" className="flex flex-wrap gap-1 rounded-xl bg-muted p-1">
          {[["", "All", pending + approved], ["pending", "Pending", pending], ["approved", "Approved", approved]].map(([key, label, count]) => (
            <button key={key} aria-pressed={filters.reviewStatus === key} onClick={() => change({ reviewStatus: String(key) })}
              className="flex items-center gap-1.5 rounded-lg px-2 py-2 text-xs font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm sm:px-3 sm:text-sm">
              {key && <span className={"size-2 rounded-full " + (key === "pending" ? "bg-amber-500" : "bg-emerald-500")} />}
              {label} <span className="tabular-nums text-muted-foreground">{count}</span>
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          Per page
          <select value={size} className="rounded-lg border bg-background px-2 py-1.5 text-foreground"
            onChange={e => { setSize(Number(e.target.value)); setPage(1); }}>
            {[10, 25, 50].map(n => <option key={n}>{n}</option>)}
          </select>
        </label>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">Could not refresh requests. <button className="underline" onClick={() => void mutate()}>Retry</button></p>}
      {data && !isLoading && followLink && !target && <p role="status">This request is no longer available.</p>}
      {!data && !error && <div className="h-28 animate-pulse rounded-xl bg-muted" aria-label="Loading requests" />}
      {data && !data.total && !isLoading && (
        <div className="rounded-xl border border-dashed py-12 text-center text-sm text-muted-foreground">
          {active ? "No requests match these filters." : "No pause or resume requests."}
        </div>
      )}
      <div aria-busy={isLoading} className="space-y-3 aria-busy:opacity-60">
        {data?.items.map(row => (
          <article {...(row === target ? { ref: targetRef, id: "focused-approval", tabIndex: -1 } : {})}
            key={[row.taskId, row.entry.id ?? row.entry.timestamp, row.kind].join(":")}
            className={"rounded-xl border border-l-4 shadow-sm transition-shadow hover:shadow-md " +
              (row === target ? "ring-2 ring-blue-500 ring-offset-2 " : "") +
              (row.approved ? "border-l-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/20" : "border-l-amber-400 bg-card")}>
            <PauseReview taskId={row.taskId} records={[row.entry]} paused={!row.approved}
              approvalRequired={row.kind === "Pause"} resumeRequired={row.kind === "Resume"}
              canReview={row.canReview} expanded={row === target}
              summary={
                <span className="flex items-center gap-3 p-4">
                  <span className={"hidden size-10 shrink-0 items-center justify-center rounded-xl sm:flex " +
                    (row.kind === "Pause" ? "bg-indigo-100 text-indigo-700" : "bg-sky-100 text-sky-700")}>
                    {row.kind === "Pause" ? <Pause className="size-4" /> : <Play className="size-4" />}
                  </span>
                  <span className="grid min-w-0 flex-1 items-center gap-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto] lg:gap-4">
                    <span className="min-w-0">
                      <span className="block break-words font-semibold">{row.name}</span>
                      <span className="mt-1 block break-words text-xs text-muted-foreground">{row.clientName}</span>
                    </span>
                    <span className="min-w-0 break-words">
                      <span className="font-medium">{row.agent}</span>
                      <span className="mt-1 block text-xs text-muted-foreground">{row.approved ? "Approved" : "Submitted"} {new Date(row.approvedAt ?? row.submitted).toLocaleString()}</span>
                    </span>
                    <span className="min-w-0 break-words">
                      <span className="font-medium">{row.kind}</span>
                      <span className="mt-1 block text-xs text-muted-foreground">{approvalReason(row.entry.reason)}</span>
                    </span>
                    <span className={"inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold " +
                      (row.approved ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900")}>
                      {row.approved ? <CheckCircle2 className="size-3.5" /> : <Clock3 className="size-3.5" />}
                      {row.approved ? "Approved" : "Pending"}
                    </span>
                  </span>
                  <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
                </span>
              }
              onApproved={() => {
                setFollowLink(false);
                setPage(current);
                void mutate();
                onApproved?.();
              }} />
          </article>
        ))}
      </div>
      {data && data.total > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <span aria-live="polite" className="text-sm text-muted-foreground">
            Showing {start + 1}–{start + data.items.length} of {data.total} requests
          </span>
          <nav aria-label="Approval pages" className="flex items-center gap-1">
            <Button size="icon" variant="outline" aria-label="Previous page" disabled={current <= 1 || isLoading}
              onClick={() => navigate(current - 1)}><ChevronLeft /></Button>
            {numbers.map((n, index) => (
              <span key={n} className="flex items-center gap-1">
                {index > 0 && n > numbers[index - 1] + 1 && <span className="text-muted-foreground">…</span>}
                <Button className="size-8" size="icon" variant={n === current ? "default" : "ghost"}
                  aria-current={n === current ? "page" : undefined} aria-label={`Page ${n}`}
                  disabled={isLoading} onClick={() => navigate(n)}>{n}</Button>
              </span>
            ))}
            <Button size="icon" variant="outline" aria-label="Next page" disabled={current >= pages || isLoading}
              onClick={() => navigate(current + 1)}><ChevronRight /></Button>
          </nav>
        </div>
      )}
    </div>
  );
}
