import { useEffect, useState, useMemo } from "react";
import { useSWRConfig } from "swr";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  Users,
  Shield,
  CheckSquare,
  Square,
  Filter,
  ChevronDown,
  ChevronUp,
  DollarSign, // 🆕 for Sales category icon
} from "lucide-react";


import { Input } from "@/components/ui/input";
import { MANAGE_ROLES, APPROVE_PAUSE, APPROVE_RESUME, validPauseLimit } from "@/lib/role-policy";

export type Permission = { id: string; name: string; description: string | null };
type Snapshot = { permissions: Permission[]; pauseLimit: number | null; approvalRequired: boolean; resumeApprovalRequired: boolean };
type Props = {
  initial: Snapshot;
  roleId?: string;
  roleName?: string;
  editable: boolean;
  permissions: Permission[];
  onDirty: (dirty: boolean) => void;
};

type PermissionCategory = {
  id: string;
  name: string;
  description: string;
  icon: React.ReactNode;
};

// ✅ Explicit permission → category mapping so they never fall into "Others"
const PERMISSION_CATEGORY_MAP: Record<string, string> = {
  // ---- Tasks ----
  [APPROVE_PAUSE]: "admin",
  [APPROVE_RESUME]: "admin",
  [MANAGE_ROLES]: "admin",
  view_social_activities: "tasks",

  // ---- Admin / Management ----
  view_role_permissions: "admin",
  view_teams_manage: "admin",
  view_user_management: "admin",

  // ---- System ----
  view_activity_logs: "system",

  // ---- Notifications ----
  view_notifications: "notifications",

  // ---- Templates ----
  template_edit: "templates",
  template_delete: "templates",
  asset_type_manage: "templates",

  // ---- User Management ----
  user_delete: "user_management",
  user_edit: "user_management",
  user_view: "user_management",

  // ---- Impersonation ----
  user_impersonate: "impersonate",

  // ---- Clients specific ----
  client_card_client_view: "clients",
  client_card_task_view: "clients",
  client_create: "clients",
  view_clients_list: "clients",
  view_clients_create: "clients",

  // ⭐ Your requested 4 to Clients:
  client_card_delete: "clients",
  client_card_Upgrade_Package: "clients",
  delete_article_topic: "clients",
  generate_biography: "clients",

  // 🧳 Packages
  view_packages_list: "packages",
  view_distribution_client_agent: "packages",
  // ⭐ Your requested 1 to Packages:
  package_create: "packages",
  // (optionally keep these in packages too if you like)
  package_edit: "packages",
  package_delete: "packages",

  // ---- Sales ----
  view_sales: "sales",

  // ---- Chat (explicit examples; heuristic also covers) ----
  chat_admin: "chat",
  chat_agent: "chat",
  chat_am: "chat",
  chat_am_ceo: "chat",
  chat_client: "chat",
  chat_data_entry: "chat",
  chat_qc: "chat",

  // ---- Dashboards ----
  view_dashboard: "dashboard",
  data_entry_dashboard: "dashboard",

  // ---- Reports ----
  view_monthly_report: "monthly_report",

  // ---- QC ----
  view_qc_dashboard: "qc",
  view_qc_review: "qc",

  // ---- Agents ----
  view_agents_list: "agents",
  view_agents_create: "agents",

  // ---- AM / CEO (will fall back to Clients/Sales heuristics too) ----
  view_am_clients_list: "clients",
  view_am_ceo_clients_list: "clients",
  view_am_clients_create: "clients",
};

export default function PermissionEditor({ initial, roleId, roleName, editable, permissions, onDirty }: Props) {
  const { mutate } = useSWRConfig();
  const [baseline, setBaseline] = useState(initial);
  const [selected, setSelected] = useState(() => new Set(initial.permissions.map(p => p.id)));
  const [resumeApprovalRequired, setResume] = useState(initial.resumeApprovalRequired);
  const [approvalRequired, setApprovalRequired] = useState(initial.approvalRequired);
  const [limit, setLimit] = useState(String(initial.pauseLimit ?? ""));
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const original = new Set(baseline.permissions.map(p => p.id));
  const value = limit === "" ? null : Number(limit);
  const changed = (id: string) => selected.has(id) !== original.has(id);
  const changes = permissions.filter(p => changed(p.id)).length + Number(value !== baseline.pauseLimit) + Number(resumeApprovalRequired !== baseline.resumeApprovalRequired) + Number(approvalRequired !== baseline.approvalRequired);
  const locked = saving || !editable;
  useEffect(() => {
    onDirty(changes > 0);
    if (!changes) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changes, onDirty]);

  function toggle(items: Permission[], enable: boolean) {
    const next = new Set(selected);
    for (const item of items) {
      if (enable) next.add(item.id);
      else next.delete(item.id);
    }
    setSelected(next);
  }

  async function save() {
    if (!roleId || locked || !validPauseLimit(value)) return;
    setSaving(true);
    try {
      const res = await fetch("/api/roles/permissions", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roleId, permissions: [...selected], pauseLimit: value, resumeApprovalRequired, approvalRequired,
          previous: { permissions: [...original], pauseLimit: baseline.pauseLimit, resumeApprovalRequired: baseline.resumeApprovalRequired, approvalRequired: baseline.approvalRequired } }),
      });
      if (!res.ok) throw new Error((await res.json()).error);
      const snapshot = { permissions: permissions.filter(p => selected.has(p.id)), pauseLimit: value, resumeApprovalRequired, approvalRequired };
      setBaseline(snapshot);
      void mutate(key => typeof key === "string" && key.split("?")[0] === `/api/role-permissions/${roleId}`,
        snapshot, { revalidate: false });
      void mutate("/api/auth/me");
      toast.success("Role permissions saved");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  const [expandedCategories, setExpandedCategories] = useState<
    Record<string, boolean>
  >({});
  const [filterCategory, setFilterCategory] = useState<string>("all");

  // Categories (with icons)
  const permissionCategories: PermissionCategory[] = [
    {
      id: "dashboard",
      name: "Dashboards",
      description: "Access to various dashboard views",
      icon: (
        <div className="w-5 h-5 bg-blue-100 rounded-md flex items-center justify-center text-blue-600 dark:bg-blue-900/40 dark:text-blue-400">
          <Shield size={14} />
        </div>
      ),
    },
    {
      id: "chat",
      name: "Chat",
      description: "Access to chat features and specific chat links",
      icon: (
        <div className="w-5 h-5 bg-purple-100 rounded-md flex items-center justify-center text-purple-600 dark:bg-purple-900/40 dark:text-purple-400">
          <Users size={14} />
        </div>
      ),
    },
    {
      id: "clients",
      name: "Clients",
      description: "Client management and viewing permissions",
      icon: (
        <div className="w-5 h-5 bg-green-100 rounded-md flex items-center justify-center text-green-600 dark:bg-green-900/40 dark:text-green-400">
          <Users size={14} />
        </div>
      ),
    },
    {
      id: "packages",
      name: "Packages",
      description: "Package management and distribution",
      icon: (
        <div className="w-5 h-5 bg-yellow-100 rounded-md flex items-center justify-center text-yellow-600 dark:bg-yellow-900/40 dark:text-yellow-400">
          <Shield size={14} />
        </div>
      ),
    },
    {
      id: "templates",
      name: "Templates",
      description: "Template editing & deletion",
      icon: (
        <div className="w-5 h-5 bg-fuchsia-100 rounded-md flex items-center justify-center text-fuchsia-600 dark:bg-fuchsia-900/40 dark:text-fuchsia-400">
          <Shield size={14} />
        </div>
      ),
    },
    {
      id: "tasks",
      name: "Tasks",
      description: "Task management and viewing",
      icon: (
        <div className="w-5 h-5 bg-orange-100 rounded-md flex items-center justify-center text-orange-600 dark:bg-orange-900/40 dark:text-orange-400">
          <CheckSquare size={14} />
        </div>
      ),
    },
    {
      id: "qc",
      name: "Quality Control",
      description: "Quality control dashboard and review",
      icon: (
        <div className="w-5 h-5 bg-red-100 rounded-md flex items-center justify-center text-red-600 dark:bg-red-900/40 dark:text-red-400">
          <Shield size={14} />
        </div>
      ),
    },
    {
      id: "agents",
      name: "Agents",
      description: "Agent management and viewing",
      icon: (
        <div className="w-5 h-5 bg-indigo-100 rounded-md flex items-center justify-center text-indigo-600 dark:bg-indigo-900/40 dark:text-indigo-400">
          <Users size={14} />
        </div>
      ),
    },
    {
      id: "admin",
      name: "Admin/Management",
      description: "Administrative and management features",
      icon: (
        <div className="w-5 h-5 bg-gray-100 rounded-md flex items-center justify-center text-gray-600 dark:bg-muted dark:text-muted-foreground">
          <Shield size={14} />
        </div>
      ),
    },
    {
      id: "user_management",
      name: "User Management",
      description: "View, edit and delete user records",
      icon: (
        <div className="w-5 h-5 bg-sky-100 rounded-md flex items-center justify-center text-sky-600 dark:bg-sky-900/40 dark:text-sky-400">
          <Users size={14} />
        </div>
      ),
    },
    {
      id: "impersonate",
      name: "Impersonation",
      description: "Assume another user's identity for support",
      icon: (
        <div className="w-5 h-5 bg-amber-100 rounded-md flex items-center justify-center text-amber-600 dark:bg-amber-900/40 dark:text-amber-400">
          <Shield size={14} />
        </div>
      ),
    },
    {
      id: "system",
      name: "System",
      description: "System utilities and activity logs",
      icon: (
        <div className="w-5 h-5 bg-pink-100 rounded-md flex items-center justify-center text-pink-600 dark:bg-pink-900/40 dark:text-pink-400">
          <Shield size={14} />
        </div>
      ),
    },
    // Dedicated Notifications category
    {
      id: "notifications",
      name: "Notifications",
      description: "In-app notifications related permissions",
      icon: (
        <div className="w-5 h-5 bg-teal-100 rounded-md flex items-center justify-center text-teal-600 dark:bg-teal-900/40 dark:text-teal-400">
          <Shield size={14} />
        </div>
      ),
    },
    // 🆕 Sales category
    {
      id: "sales",
      name: "Sales",
      description: "Sales dashboards and reports",
      icon: (
        <div className="w-5 h-5 bg-emerald-100 rounded-md flex items-center justify-center text-emerald-600 dark:bg-emerald-900/40 dark:text-emerald-400">
          <DollarSign size={14} />
        </div>
      ),
    },
    // 🆕 Monthly Report category
    {
      id: "monthly_report",
      name: "Monthly Report",
      description: "Access to Monthly Report",
      icon: (
        <div className="w-5 h-5 bg-violet-100 rounded-md flex items-center justify-center text-violet-600 dark:bg-violet-900/40 dark:text-violet-400">
          <Shield size={14} />
        </div>
      ),
    },
  ];

  // Categorize permissions (explicit map → heuristic fallback → uncategorized)
  const categorizedPermissions = useMemo(() => {
    const categorized: Record<string, Permission[]> = {};

    // Initialize known categories
    permissionCategories.forEach((cat) => {
      categorized[cat.id] = [];
    });

    // Fallback bucket
    categorized["uncategorized"] = [];

    permissions.forEach((permission) => {
      // 1) Explicit mapping wins
      const mapped = PERMISSION_CATEGORY_MAP[permission.id];
      if (mapped && categorized[mapped]) {
        categorized[mapped].push(permission);
        return;
      }

      // 2) Heuristic fallback
      let foundCategory = false;
      for (const category of permissionCategories) {
        if (
          permission.id.includes(category.id) ||
          (permission.description &&
            permission.description
              .toLowerCase()
              .includes(category.name.toLowerCase()))
        ) {
          categorized[category.id].push(permission);
          foundCategory = true;
          break;
        }
      }

      // 3) Uncategorized if nothing matched
      if (!foundCategory) {
        categorized["uncategorized"].push(permission);
      }
    });

    return categorized;
  }, [permissions]);

  // Toggle category expansion
  const toggleCategory = (categoryId: string) => {
    setExpandedCategories((prev) => ({
      ...prev,
      [categoryId]: !(prev[categoryId] ?? true),
    }));
  };

  // Filter permissions by category (chip filter)
  const filteredPermissions = useMemo(() => {
    if (filterCategory === "all") return categorizedPermissions;
    return {
      [filterCategory]: categorizedPermissions[filterCategory] || [],
    };
  }, [categorizedPermissions, filterCategory]);

  const selectedRole = roleId ? { id: roleId, permissions: [...selected] } : null;
  return (
        <section className="lg:col-span-3 rounded-xl border bg-white shadow-sm flex flex-col min-h-[70vh] max-h-[82vh] overflow-hidden dark:bg-card">
          <div className="p-4 border-b flex items-center justify-between">
            <div>
              <h2 className="font-semibold text-lg flex items-center gap-2">
                <Shield size={18} className="text-blue-500" />
                Permissions
              </h2>
              <p className="text-sm text-gray-500 dark:text-muted-foreground">
                {permissions.length} available permissions
              </p>
            </div>

            {selectedRole ? (
              <div className="flex items-center gap-2">
                <span className="text-sm text-gray-600 dark:text-muted-foreground">
                  Managing permissions for:
                </span>
                <span className="px-3 py-1 bg-blue-100 text-blue-800 rounded-full text-sm font-medium dark:bg-blue-900/40 dark:text-blue-300">
                  {roleName || selectedRole.id}
                </span>
              </div>
            ) : (
              <div className="text-sm text-gray-400 flex items-center gap-1 dark:text-muted-foreground">
                <Shield size={16} />
                Select a role to manage permissions
              </div>
            )}
          </div>

          {selectedRole && (
            <div className="p-4 border-b bg-gray-50 dark:bg-muted/40">
              <div className="flex items-center gap-3 mb-3">
                <Filter size={16} className="text-gray-500 dark:text-muted-foreground" />
                <span className="text-sm font-medium text-gray-700 dark:text-foreground">
                  Filter by category:
                </span>
                <Input aria-label="Search permissions" placeholder="Search permissions" value={search}
                  onChange={e => setSearch(e.target.value)} className="ml-auto h-8 max-w-52" />
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => setFilterCategory("all")}
                  className={cn(
                    "px-3 py-1.5 rounded-full text-sm transition-colors",
                    filterCategory === "all"
                      ? "bg-blue-100 text-blue-800 border border-blue-200 dark:bg-blue-900/40 dark:text-blue-300 dark:border-blue-800"
                      : "bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-muted dark:text-foreground dark:hover:bg-muted",
                  )}
                >
                  All Categories
                </button>

                {permissionCategories.map((category) => (
                  <button
                    key={category.id}
                    onClick={() => setFilterCategory(category.id)}
                    className={cn(
                      "px-3 py-1.5 rounded-full text-sm transition-colors flex items-center gap-2",
                      filterCategory === category.id
                        ? "bg-blue-100 text-blue-800 border border-blue-200 dark:bg-blue-900/40 dark:text-blue-300 dark:border-blue-800"
                        : "bg-gray-100 text-gray-700 hover:bg-gray-200 dark:bg-muted dark:text-foreground dark:hover:bg-muted",
                    )}
                  >
                    {category.icon}
                    {category.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="relative flex-1 overflow-hidden">
            <div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-6 bg-linear-to-b from-white to-transparent dark:from-card" />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 h-6 bg-linear-to-t from-white to-transparent dark:from-card" />

            <div className="h-full overflow-y-auto p-4 pr-3 md:p-5 md:pr-4 [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-track]:bg-gray-100 [&::-webkit-scrollbar-track]:rounded-full [&::-webkit-scrollbar-thumb]:bg-linear-to-b [&::-webkit-scrollbar-thumb]:from-blue-300 [&::-webkit-scrollbar-thumb]:to-indigo-400 [&::-webkit-scrollbar-thumb]:rounded-full hover:[&::-webkit-scrollbar-thumb]:from-blue-400 hover:[&::-webkit-scrollbar-thumb]:to-indigo-500 dark:[&::-webkit-scrollbar-track]:bg-muted">
              {!selectedRole && (
                <div className="text-center py-12">
                  <Shield size={48} className="mx-auto text-gray-300 mb-3" />
                  <p className="text-gray-500 dark:text-muted-foreground">
                    Select a role to manage its permissions
                  </p>
                </div>
              )}

              {selectedRole && (
                <div className="space-y-4">
                  {Object.entries(filteredPermissions).map(
                    ([categoryId, items]) => {
                      const perms = items.filter(p => [p.id, p.name, p.description].join(" ").toLowerCase().includes(search.trim().toLowerCase()));
                      const showLimit = categoryId === "tasks" && "pause limit".includes(search.trim().toLowerCase());
                      const showApproval = categoryId === "tasks" && "require pause and resume approval require approval to pause require approval to resume".includes(search.trim().toLowerCase());
                      if (!perms.length && !showLimit && !showApproval) return null;
                      const allSelected = perms.every(p => selected.has(p.id));

                      const category = permissionCategories.find(
                        (c) => c.id === categoryId,
                      ) || {
                        id: categoryId,
                        name:
                          categoryId === "uncategorized"
                            ? "Other Permissions"
                            : categoryId,
                        description: "Uncategorized permissions",
                        icon: <Shield size={14} />,
                      };

                      const isExpanded = expandedCategories[categoryId] ?? true;

                      return (
                        <div
                          key={categoryId}
                          className="border rounded-lg overflow-hidden"
                        >
                          <button
                            className="w-full p-4 bg-gray-50 flex items-center justify-between text-left dark:bg-muted/40"
                            onClick={() => toggleCategory(categoryId)}
                          >
                            <div className="flex items-center gap-3">
                              {category.icon}
                              <div>
                                <h3 className="font-medium text-gray-800 dark:text-foreground">
                                  {category.name}
                                </h3>
                                <p className="text-sm text-gray-500 dark:text-muted-foreground">
                                  {category.description}
                                </p>
                              </div>
                            </div>
                            <div className="text-gray-400 dark:text-muted-foreground">
                              {isExpanded ? (
                                <ChevronUp size={20} />
                              ) : (
                                <ChevronDown size={20} />
                              )}
                            </div>
                          </button>

                          {isExpanded && (
                            <div className="p-4 bg-white grid grid-cols-1 md:grid-cols-2 gap-3 dark:bg-card">
                              {showLimit && (
                                <label className="flex items-center justify-between gap-3 rounded-lg border p-3 md:col-span-2">
                                  <span>
                                    <span className="font-medium">Paused tasks per client</span>
                                  </span>
                                  <Input type="number" min={0} max={2147483647} step={1} placeholder="Unlimited"
                                    className="w-28" disabled={locked} value={limit} onChange={e => setLimit(e.target.value)} />
                                </label>
                              )}
                              {showApproval && (
                                <fieldset className="space-y-3 rounded-lg border p-3 md:col-span-2" disabled={locked}>
                                  <label className="flex gap-3 font-medium">
                                    <input type="checkbox" className="size-4 accent-blue-600"
                                      ref={el => { if (el) el.indeterminate = approvalRequired !== resumeApprovalRequired; }}
                                      checked={approvalRequired && resumeApprovalRequired}
                                      onChange={e => { setApprovalRequired(e.target.checked); setResume(e.target.checked); }} />
                                    Require pause and resume approval
                                  </label>
                                  <div className="ml-2 space-y-2 border-l pl-5 text-sm">
                                    <label className="flex gap-2">
                                      <input type="checkbox" checked={approvalRequired} disabled={!approvalRequired && !resumeApprovalRequired}
                                        onChange={e => setApprovalRequired(e.target.checked)} />
                                      Require approval to pause
                                    </label>
                                    <label className="flex gap-2">
                                      <input type="checkbox" checked={resumeApprovalRequired} disabled={!approvalRequired && !resumeApprovalRequired}
                                        onChange={e => setResume(e.target.checked)} />
                                      Require approval to resume
                                    </label>
                                  </div>
                                </fieldset>
                              )}
                              {perms.map((p) => {
                                const checked =
                                  selectedRole.permissions.includes(p.id);
                                return (
                                  <label
                                    key={p.id}
                                    className="flex items-start gap-3 rounded-lg border p-3 hover:bg-gray-50 transition-colors dark:hover:bg-muted/40"
                                  >
                                    <div className="mt-0.5">
                                      {checked ? (
                                        <CheckSquare
                                          size={20}
                                          className="text-blue-600 dark:text-blue-400"
                                        />
                                      ) : (
                                        <Square
                                          size={20}
                                          className="text-gray-400 dark:text-muted-foreground"
                                        />
                                      )}
                                      <input
                                        type="checkbox"
                                        className="hidden"
                                        disabled={locked}
                                        checked={checked}
                                        onChange={(e) =>
                                          toggle(
                                            [p],
                                            e.target.checked,
                                          )
                                        }
                                      />
                                    </div>
                                    <div className="flex-1">
                                      <div className="font-medium text-gray-800 dark:text-foreground">
                                        {p.name}
                                        {changed(p.id) && <span className="ml-2 text-xs text-blue-600">{checked ? "Added" : "Removed"}</span>}
                                      </div>
                                      {p.description ? (
                                        <div className="text-sm text-gray-600 mt-1 dark:text-muted-foreground">
                                          {p.description}
                                        </div>
                                      ) : null}
                                    </div>
                                  </label>
                                );
                              })}
                              {editable && perms.length > 1 && (
                                <button disabled={saving} className="justify-self-start text-xs text-blue-600 hover:underline md:col-span-2"
                                  onClick={() => toggle(perms, !allSelected)}>
                                  {allSelected ? "Clear visible" : "Select visible"}
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    },
                  )}
                </div>
              )}
            </div>
          </div>
          {changes > 0 && (
            <div className="flex items-center justify-end gap-3 border-t p-3 text-sm">
              <span className="mr-auto">{changes} unsaved</span>
              <button disabled={saving} onClick={() => { setSelected(original); setResume(baseline.resumeApprovalRequired); setApprovalRequired(baseline.approvalRequired); setLimit(String(baseline.pauseLimit ?? "")); }}>Discard</button>
              <button disabled={saving || !validPauseLimit(value)} className="rounded-lg bg-blue-600 px-3 py-2 text-white hover:bg-blue-700" onClick={save}>
                {saving ? "Saving..." : "Save changes"}
              </button>
            </div>
          )}
        </section>
  );
}
