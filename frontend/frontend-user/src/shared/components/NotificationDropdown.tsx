import { Bell, CheckCheck, Clock, Info, Refrigerator, ShoppingCart } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { statisticsApi, type NotificationType, type UserNotification } from "@/modules/statistics/api/statisticsApi";
import { relativeTime } from "@/shared/utils/date";

const POLL_INTERVAL_MS = 60_000;

const TYPE_META: Record<NotificationType, { to: string; icon: typeof Bell }> = {
  expiration: { to: "/fridge", icon: Refrigerator },
  meal_reminder: { to: "/meal-planner", icon: Clock },
  shopping_update: { to: "/shopping", icon: ShoppingCart },
  system: { to: "/dashboard", icon: Info },
};

function timeAgo(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diffMs)) return "";
  if (diffMs < 24 * 3600 * 1000) return relativeTime(iso);
  return `${Math.floor(diffMs / (24 * 3600 * 1000))} ngày trước`;
}

function linkFor(item: UserNotification): string {
  if (item.type === "shopping_update" && item.related_id) return `/shopping/${item.related_id}`;
  return TYPE_META[item.type]?.to ?? "/dashboard";
}

export function NotificationDropdown() {
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<UserNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const data = await statisticsApi.getNotifications(20);
      setNotifications(data.items);
      setUnreadCount(data.unreadCount);
      setError(null);
    } catch {
      setError("Không tải được thông báo");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    void load();
    const timer = window.setInterval(() => void load(), POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  // Refresh when opening and close on outside click.
  useEffect(() => {
    if (!open) return;
    void load();
    function onClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open, load]);

  async function markRead(item: UserNotification) {
    if (item.is_read) return;
    setNotifications((prev) => prev.map((n) => (n.id === item.id ? { ...n, is_read: true } : n)));
    setUnreadCount((count) => Math.max(0, count - 1));
    try {
      await statisticsApi.markNotificationRead(item.id);
    } catch {
      void load();
    }
  }

  async function markAllRead() {
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    setUnreadCount(0);
    try {
      await statisticsApi.markAllNotificationsRead();
    } catch {
      void load();
    }
  }

  return (
    <div className="relative" ref={containerRef}>
      <button onClick={() => setOpen((value) => !value)} className="relative grid h-11 w-11 place-items-center rounded-xl bg-[#f1eef8] text-[#ffad1f]" title="Thông báo">
        <Bell className="h-5 w-5" />
        {unreadCount > 0 && <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-[#ef3d3d] px-1 text-xs font-bold text-white">{unreadCount > 99 ? "99+" : unreadCount}</span>}
      </button>
      {open && (
        <div className="absolute right-0 top-14 z-50 w-80 max-w-[calc(100vw-2rem)] rounded-[8px] bg-white p-3 shadow-[0_22px_70px_rgba(37,28,52,0.24)]">
          <div className="mb-2 flex items-center justify-between">
            <b>Thông báo</b>
            <button
              className="inline-flex items-center gap-1 text-xs font-bold text-[#7655aa] disabled:opacity-50"
              onClick={() => void markAllRead()}
              disabled={unreadCount === 0}
            >
              <CheckCheck className="h-3 w-3" /> Đánh dấu đã đọc
            </button>
          </div>
          <div className="max-h-96 space-y-2 overflow-y-auto">
            {loading && notifications.length === 0 && <p className="py-6 text-center text-xs text-[#9188a1]">Đang tải...</p>}
            {!loading && error && notifications.length === 0 && <p className="py-6 text-center text-xs text-red-600">{error}</p>}
            {!loading && !error && notifications.length === 0 && <p className="py-6 text-center text-xs text-[#9188a1]">Không có thông báo nào</p>}
            {notifications.map((item) => {
              const Icon = TYPE_META[item.type]?.icon ?? Info;
              return (
                <Link
                  key={item.id}
                  to={linkFor(item)}
                  onClick={() => { void markRead(item); setOpen(false); }}
                  className={`flex gap-3 rounded-[8px] p-3 text-sm ${item.is_read ? "bg-[#f7f5fa]" : "bg-[#fff7e6]"}`}
                >
                  <Icon className="mt-1 h-4 w-4 shrink-0 text-[#7655aa]" />
                  <span className="min-w-0">
                    <b className="block">{item.title}</b>
                    <span className="block text-xs text-[#746d82]">{item.message}</span>
                    <span className="block text-[10px] text-[#9188a1]">{timeAgo(item.created_at)}</span>
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
