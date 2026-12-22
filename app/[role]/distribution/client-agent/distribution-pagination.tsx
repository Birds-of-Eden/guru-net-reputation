import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from "lucide-react";
import { Button } from "@/components/ui/button";

type Props = {
  current: number;
  pages: number;
  total: number;
  size: number;
  onPage: (page: number) => void;
  onSize: (size: number) => void;
};

export function DistributionPagination({ current, pages, total, size, onPage, onSize }: Props) {
  const start = Math.max(1, Math.min(current - 2, pages - 4));
  const offset = (current - 1) * size;
  const arrow = (label: string, target: number, Icon: typeof ChevronLeft) => (
    <Button
      type="button"
      aria-label={label}
      title={label}
      variant="outline"
      size="icon"
      className="size-8 rounded-lg bg-transparent sm:size-9"
      disabled={target === current || target < 1 || target > pages}
      onClick={() => onPage(target)}
    >
      <Icon className="size-4" />
    </Button>
  );

  return (
    <nav
      aria-label="Client pages"
      className="flex flex-wrap items-center justify-center gap-3 rounded-2xl border bg-card p-3 text-sm shadow-sm md:justify-between"
    >
      <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
        <span aria-live="polite" aria-atomic="true" className="tabular-nums text-muted-foreground">
          <strong className="font-semibold text-foreground">
            {offset + 1}–{Math.min(offset + size, total)}
          </strong> of {total} clients
        </span>
        <label className="flex items-center gap-2 text-muted-foreground">
          Per page
          <select
            value={size}
            onChange={(event) => onSize(Number(event.target.value))}
            className="h-9 rounded-lg border bg-background px-2 font-medium text-foreground focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            {[12, 24, 48].map((value) => <option key={value}>{value}</option>)}
          </select>
        </label>
      </div>
      {pages > 1 && (
        <div className="flex items-center gap-1">
          {arrow("First page", 1, ChevronsLeft)}
          {arrow("Previous page", current - 1, ChevronLeft)}
          <span className="px-2 tabular-nums sm:hidden">{current} / {pages}</span>
          {Array.from({ length: Math.min(pages, 5) }, (_, index) => {
            const page = start + index;
            return (
              <Button
                type="button"
                key={page}
                aria-label={`Page ${page} of ${pages}`}
                aria-current={page === current ? "page" : undefined}
                variant="ghost"
                className="hidden h-9 min-w-9 rounded-lg px-2 tabular-nums aria-[current=page]:bg-indigo-600 aria-[current=page]:text-white sm:inline-flex"
                onClick={() => onPage(page)}
              >
                {page}
              </Button>
            );
          })}
          {arrow("Next page", current + 1, ChevronRight)}
          {arrow("Last page", pages, ChevronsRight)}
        </div>
      )}
    </nav>
  );
}
