"use client";

import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Props = {
  currentPage: number;
  totalPages: number;
  pageSize: number;
  changePage: (page: number) => void;
  onPageSizeChange: (size: number) => void;
};

export function ClientPagination({ currentPage, totalPages, pageSize, changePage, onPageSizeChange }: Props) {
  return (
    <nav aria-label="Clients pagination" className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t pt-4 text-sm">
      <div className="flex items-center gap-2">
        <span>Clients per page</span>
        <Select value={String(pageSize)} onValueChange={(value) => {
          onPageSizeChange(Number(value));
          changePage(1);
        }}>
          <SelectTrigger aria-label="Clients per page" className="w-20">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {[12, 24, 48].map((size) => (
              <SelectItem key={size} value={String(size)}>{size}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" disabled={currentPage === 1} onClick={() => changePage(currentPage - 1)}>
          Previous
        </Button>
        <span aria-live="polite" className="px-1 tabular-nums">Page {currentPage} of {totalPages}</span>
        <Button variant="outline" size="sm" disabled={currentPage === totalPages} onClick={() => changePage(currentPage + 1)}>
          Next
        </Button>
      </div>
    </nav>
  );
}
