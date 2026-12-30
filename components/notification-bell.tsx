// components/notification-bell.tsx
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Bell } from "lucide-react";
import {
  useUnreadCount,
  useNotifications,
  markOneRead,
  markAllRead,
} from "@/lib/hooks/use-notifications";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useRouter } from "next/navigation";

type NotificationBellProps = {
  apiBase?: string; // defaults to "/api/notifications"
};

function htmlToText(input: unknown): string {
  const html = String(input ?? "");
  if (!html) return "";
  if (typeof window === "undefined") {
    return html
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
  const doc = new DOMParser().parseFromString(html, "text/html");
  return (doc.body.textContent || "").replace(/\s+/g, " ").trim();
}

function truncateWords(text: string, maxWords: number): string {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return text;
  return `${words.slice(0, maxWords).join(" ")}…`;
}

export function NotificationBell({ apiBase = "/api/notifications" }: NotificationBellProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  // SWR hooks
  const {
    count,
    isLoading: countLoading,
    error: countError,
    refresh: refreshCount,
  } = useUnreadCount(apiBase);

  const {
    list,
    isLoading: listLoading,
    error: listError,
    refresh: refreshList,
  } = useNotifications("onlyUnread=0&take=20", apiBase);

  // Ensure we always render with an array to avoid runtime errors when API shape changes
  const items = useMemo(() => {
    // Common shapes: array, { notifications: [...] }, null/undefined
    const raw = Array.isArray(list)
      ? list
      : Array.isArray((list as any)?.notifications)
      ? (list as any).notifications
      : [];
    return raw.filter(Boolean);
  }, [list]);

  // sound
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const prevCountRef = useRef<number | null>(null);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return localStorage.getItem("notifSound") === "on";
  });

  // init audio once
  useEffect(() => {
    if (!audioRef.current) {
      audioRef.current = new Audio("/sounds/notify.wav");
      audioRef.current.preload = "auto";
      audioRef.current.volume = 1.0;
    }
  }, []);

  // persist preference
  useEffect(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem("notifSound", soundEnabled ? "on" : "off");
    }
  }, [soundEnabled]);

  // play sound when unread count increases (skip first load)
  useEffect(() => {
    if (prevCountRef.current === null) {
      prevCountRef.current = count; // baseline
      return;
    }
    const prev = prevCountRef.current;
    if (soundEnabled && count > prev) {
      audioRef.current?.play().catch(() => {
        // autoplay blocked: ignore; user can toggle Sound to grant
      });
      if (typeof navigator?.vibrate === "function" && document.hidden) {
        navigator.vibrate(120);
      }
    }
    prevCountRef.current = count;
  }, [count, soundEnabled]);

  // open one notification
  const openNotification = async (n: any) => {
    setOpen(false);
    await markOneRead(n.id, apiBase);
    refreshCount();
    refreshList();
    if (!n.targetPath) return;
    if (n.targetPath.startsWith("/admin/tasks?tab=approvals") && n.targetPath === location.pathname + location.search) {
      document.getElementById("focused-approval")?.scrollIntoView({ block: "center" });
      return;
    }
    router.push(n.targetPath, { scroll: !n.targetPath.startsWith("/admin/tasks?tab=approvals") });
  };

  // header right controls
  const HeaderControls = () => (
    <div className="flex items-center gap-2">
      <label className="text-xs text-gray-600 inline-flex items-center dark:text-muted-foreground">
        <input
          type="checkbox"
          checked={soundEnabled}
          onChange={async (e) => {
            const on = e.target.checked;
            setSoundEnabled(on);
            if (on) {
              try {
                await audioRef.current?.play(); // user gesture → unlock audio
              } catch {}
            }
          }}
          className="mr-1"
        />
        Sound
      </label>
      <Button
        variant="ghost"
        size="sm"
        onClick={async () => {
          await markAllRead(apiBase);
          refreshCount();
          refreshList();
        }}
      >
        Mark all read
      </Button>
    </div>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Open notifications"
          className="relative h-7 w-7 text-gray-400 hover:text-gray-600 dark:text-muted-foreground dark:hover:text-muted-foreground"
        >
          <Bell className="h-3 w-3" />
          {count > 0 && (
            <span className="absolute -top-1 -right-1 min-w-4 h-4 text-[10px] px-1 bg-red-500 text-white rounded-full flex items-center justify-center">
              {count}
            </span>
          )}
        </Button>
      </PopoverTrigger>

      <PopoverContent className="w-80 p-0">
        <div className="p-3 border-b flex items-center justify-between">
          <span className="font-medium">Notifications</span>
          <HeaderControls />
        </div>

        {/* states */}
        {countError || listError ? (
          <div className="p-4 text-sm text-red-600 dark:text-red-400">
            Failed to load notifications.
          </div>
        ) : listLoading && countLoading ? (
          <div className="p-4 text-sm text-gray-500 dark:text-muted-foreground">Loading…</div>
        ) : (
          <div className="max-h-80 overflow-y-auto">
            {items.length === 0 ? (
              <div className="p-4 text-sm text-gray-500 dark:text-muted-foreground">No notifications</div>
            ) : (
              items.map((n: any) => (
                <button
                  key={n.id}
                  onClick={() => openNotification(n)}
                  className={`w-full text-left p-3 hover:bg-gray-50 border-b dark:hover:bg-muted/40 ${
                    n.isRead ? "" : "bg-blue-50 dark:bg-blue-950/40"
                  }`}
                >
                  <div
                    className={`text-sm ${
                      n.isRead ? "text-gray-700 dark:text-foreground" : "font-medium"
                    }`}
                  >
                    {truncateWords(htmlToText(n.message), 10)}
                  </div>
                  <div className="text-xs text-gray-500 dark:text-muted-foreground">
                    {new Date(n.createdAt).toLocaleString()}
                  </div>
                </button>
              ))
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
