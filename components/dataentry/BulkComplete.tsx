"use client";

import { useState } from "react";
import { format } from "date-fns";
import { Check, CheckCheck, ChevronsUpDown, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { completionRows, openStatuses, rowErrors, type CompletionRow } from "@/lib/bulk-completion";
import type { DETask } from "./DataEntryCompleteTasksPanel";

type Props = {
  clientId: string;
  clientEmail?: string | null;
  agents: { id: string; name?: string | null; email?: string | null }[];
  tasks: DETask[];
  refresh: () => void;
};

const selectStyle = "mt-1 h-10 w-full rounded-md border bg-background px-2 text-sm font-normal";
const group = (t: DETask) => t.category?.id ?? "uncategorized";

export default function BulkComplete(props: Props) {
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  return <Dialog open={open} onOpenChange={next => { if (!saving) setOpen(next); }}>
    <Button onClick={() => setOpen(true)} className="gap-2 bg-emerald-700 text-white hover:bg-emerald-800">
      <CheckCheck className="size-4" /> Bulk Completed
    </Button>
    {open && <Workflow {...props} saving={saving} setSaving={setSaving} close={() => setOpen(false)} />}
  </Dialog>;
}

function Workflow({ tasks, agents, clientId, clientEmail, refresh, close, saving, setSaving }: Props & {
  close: () => void; saving: boolean; setSaving: (saving: boolean) => void;
}) {
  const [category, setCategory] = useState("");
  const [agentId, setAgent] = useState("");
  const [agentOpen, setAgentOpen] = useState(false);
  const today = format(new Date(), "yyyy-MM-dd");
  const [date, setDate] = useState("");
  const dateError = !date ? "Select a completion date." : date > today ? "Select today or an earlier date." : "";
  const [text, setText] = useState("");
  const sheetPaste = text.includes("\t");
  const [rows, setRows] = useState<CompletionRow[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState("");
  const groups = new Map<string, {name: string; tasks: DETask[]}>();
  for (const task of tasks) {
    const key = group(task);
    if (!groups.has(key)) groups.set(key, { name: task.category?.name || "Uncategorized", tasks: [] });
    if (openStatuses.some(status => status === task.status)) groups.get(key)!.tasks.push(task);
  }
  const available = groups.get(category)?.tasks ?? [];
  const agent = agents.find(a => a.id === agentId);
  const reviewing = rows.length > 0;
  const errors = rowErrors(rows);
  const valid = !!agent && !dateError && rows.length <= 200 &&
    rows.every((r, i) => !errors[i] && available.some(t => t.id === r.taskId));

  function change(next: CompletionRow[]) {
    setConfirmed(false);
    if (!next.length) setVisible(false);
    setError("");
    setRows(next);
  }

  function review() {
    const next = completionRows(text, available, clientEmail || "");
    if (!next.length || next.length > 200) return setError("Paste between 1 and 200 rows.");
    change(next);
  }

  async function save() {
    if (!confirmed || !valid || saving || !reviewing) return;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/tasks/bulk-complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId, categoryId: category === "uncategorized" ? null : category,
          agentId, completedAt: new Date(date + "T00:00:00").toISOString(),
          reviewed: confirmed, rows,
        }),
      });
      const result = await response.json();
      if (!response.ok) return setError(result.error || "Approval failed.");
      toast.success(`${result.approved} tasks completed and QC approved`);
      refresh();
      close();
    } catch {
      setError("Could not verify the result. Refresh tasks before retrying.");
    } finally {
      setSaving(false);
    }
  }

  return <DialogContent
    className={reviewing ? "sm:max-w-[95vw]" : "sm:max-w-xl"}
    onEscapeKeyDown={e => { if (saving) e.preventDefault(); }}
    onInteractOutside={e => e.preventDefault()}
  >
    <DialogTitle>{reviewing ? "Review completed tasks" : "Bulk Completed"}</DialogTitle>
    <DialogDescription>
      {reviewing ? `${groups.get(category)?.name} · ${agent?.name || agent?.email} · ${date} · ${rows.length} rows`
        : "Choose one category from your assigned tasks across all pages."}
    </DialogDescription>
    {!reviewing ? <>
      <label className="text-sm font-medium">Category *
        <select className={selectStyle} value={category} onChange={e => {
          setCategory(e.target.value); setText(""); setError("");
        }}>
          <option value="">Select category…</option>
          {[...groups].map(([id, g]) => <option key={id} value={id} disabled={!g.tasks.length}>
            {g.name} ({g.tasks.length} open)
          </option>)}
        </select>
      </label>
      {category && <>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="min-w-0 text-sm font-medium">
            <label htmlFor="bulk-agent">Done by (Agent) *</label>
            <Popover modal open={agentOpen} onOpenChange={setAgentOpen}>
              <PopoverTrigger asChild>
                <Button id="bulk-agent" type="button" variant="outline"
                  className="mt-1 h-10 w-full justify-between font-normal">
                  <span className="truncate">{agent?.name || agent?.email || agent?.id || "Select agent…"}</span>
                  <ChevronsUpDown className="size-4 opacity-50" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-0">
                <Command>
                  <CommandInput placeholder="Search by name or email…" />
                  <CommandList className="max-h-56">
                    <CommandEmpty>No agents found.</CommandEmpty>
                    {agents.map(a => (
                      <CommandItem key={a.id} value={a.id} keywords={[a.name || "", a.email || ""]}
                        onSelect={() => { setAgent(a.id); setAgentOpen(false); }}>
                        <span className="min-w-0 truncate">
                          {a.name || a.email || a.id}
                          {a.name && a.email && <span className="block truncate text-xs text-muted-foreground">{a.email}</span>}
                        </span>
                        {agentId === a.id && <Check className="ml-auto size-4" />}
                      </CommandItem>
                    ))}
                  </CommandList>
                </Command>
              </PopoverContent>
            </Popover>
          </div>
          <label className="text-sm font-medium">Completed At *
            <Input className="mt-1 h-10 aria-invalid:border-red-500" type="date" required
              aria-invalid={!!dateError} aria-describedby={dateError ? "bulk-date-error" : undefined}
              max={today} value={date} onChange={e => setDate(e.target.value)} />
            {dateError && <span id="bulk-date-error" className="mt-1 block text-xs text-red-600 dark:text-red-400">{dateError}</span>}
          </label>
        </div>
        <label className="text-sm font-medium">Completed links *
          <Textarea className="mt-2 min-h-36 max-h-64 font-mono text-xs" autoComplete="off"
            spellCheck={false} readOnly={sheetPaste}
            value={sheetPaste ? text.split(/\r?\n/).map(line => line.split("\t").find(cell => /^https?:\/\//i.test(cell)) || "").join("\n") : text}
            onPaste={e => {
              const paste = e.clipboardData.getData("text/plain");
              if (paste.includes("\t") || sheetPaste) {
                e.preventDefault();
                setText(paste);
              }
            }}
            onChange={e => setText(e.target.value)}
            placeholder="Paste one URL per line or copy columns B–E from Google Sheets" />
        </label>
        <p className="text-xs text-muted-foreground">Sheet order: Link → Username → Email → Password. Review each match before approving.</p>
        {sheetPaste && <div className="flex items-center justify-between text-sm">
          Credentials hidden until review
          <Button variant="outline" size="sm" onClick={() => setText("")}>Clear paste</Button>
        </div>}
      </>}
    </> : <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>Check each task, link, email, username and password. Blank credentials keep existing values.</span>
        <label><input type="checkbox" checked={visible} onChange={e => setVisible(e.target.checked)} /> Show passwords</label>
      </div>
      <fieldset disabled={saving} className="min-w-0 max-h-[48dvh] overflow-auto rounded-lg border">
        <table className="w-full min-w-[1050px] text-left text-sm">
          <thead className="sticky top-0 z-10 bg-muted"><tr>
            {["#", "Task", "Completed link", "Email", "Username", "Password", ""].map(h =>
              <th key={h} className="px-2 py-3">{h}</th>)}
          </tr></thead>
          <tbody>{rows.map((row, i) => {
            const update = (patch: Partial<CompletionRow>) => change(rows.map((r, j) => i === j ? {...r, ...patch} : r));
            return <tr key={i} className="border-t align-top">
              <td className="p-3">{i + 1}</td>
              <td className="w-64 p-1">
                <select aria-label={`Task ${i+1}`} className={selectStyle + " max-w-60"} value={row.taskId}
                  onChange={e => update({taskId: e.target.value, updatedAt: available.find(t => t.id === e.target.value)?.updatedAt})}>
                  <option value="">Select task…</option>
                  {available.map(t => <option key={t.id} value={t.id}>{t.name} · {t.id.slice(-6)}</option>)}
                </select>
                {errors[i] && <p className="text-xs text-red-600">{errors[i]}</p>}
              </td>
              {(["link","email","username","password"] as const).map(field =>
                <td key={field} className="p-2">
                  <Input aria-label={`${field} ${i+1}`} autoComplete="off" spellCheck={false}
                    type={field === "password" && !visible ? "password" : "text"}
                    value={row[field]} onChange={e => update({[field]: e.target.value})} />
                </td>)}
              <td className="p-2"><Button variant="ghost" size="icon" aria-label={`Remove row ${i+1}`}
                onClick={() => change(rows.filter((_, j) => i !== j))}><Trash2 className="size-4" /></Button></td>
            </tr>;
          })}</tbody>
        </table>
      </fieldset>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={confirmed} disabled={!valid} onChange={e => setConfirmed(e.target.checked)} />
        I verified all matches and credentials. Reassign these tasks to the selected agent and approve QC with a Good rating.
      </label>
    </>}
    {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    <div className="flex justify-end gap-2">
      <Button variant="outline" disabled={saving} onClick={() => reviewing ? change([]) : close()}>
        {reviewing ? "Back to paste" : "Cancel"}
      </Button>
      {reviewing ? <Button disabled={!valid || !confirmed || saving} onClick={save}>
        {saving ? "Saving…" : `Complete & QC approve (${rows.length})`}
      </Button> : <Button disabled={!category || !valid || !text.trim()} onClick={review}>Review tasks</Button>}
    </div>
  </DialogContent>;
}
