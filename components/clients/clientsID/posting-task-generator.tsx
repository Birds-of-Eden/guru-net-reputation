"use client";

import { useState } from "react";
import { Rocket } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader,
  DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";

export interface PostingPreview {
  category: string;
  requiredFrequency: number;
  postingCycle: string;
  existing: { id: string; name: string; status: string }[];
  tasks: { name: string; dueDate: string; month: number }[];
}

interface Props {
  endpoint: string;
  assetName: string;
  clientName: string;
  preview: PostingPreview;
  onSuccess: () => void;
}

export function PostingTaskGenerator({ endpoint, assetName, clientName, preview, onSuccess }: Props) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  async function generate() {
    setLoading(true);
    try {
      const response = await fetch(endpoint, { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message);
      toast.success(data.message);
      setOpen(false);
      onSuccess();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to generate tasks");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" type="button" disabled={loading}>
          <Rocket className="size-4" /> Generate Posting Tasks
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{assetName} · {preview.category}</DialogTitle>
          <DialogDescription>{clientName} · {preview.postingCycle}</DialogDescription>
        </DialogHeader>
        <ul className="max-h-[50vh] overflow-y-auto text-sm">
          {preview.tasks.map(task => (
            <li key={task.name} className="flex justify-between gap-3 border-b py-2">
              <span>Month {task.month} · {task.name}</span>
              <time className="shrink-0">{new Date(task.dueDate).toLocaleDateString()}</time>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
          <Button disabled={loading} onClick={generate}>
            {loading ? "Generating…" : `Generate ${preview.tasks.length} tasks`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
