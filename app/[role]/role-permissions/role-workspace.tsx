// app/[role]/role-permissions/page.tsx

"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { Toaster, toast } from "sonner";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";
import PermissionEditor, { type Permission } from "./permission-editor";
import {
  Search,
  Plus,
  Edit,
  Users,
  Trash2,
  X,
} from "lucide-react";

type Role = {
  id: string;
  name: string;
  description?: string | null;
  _count?: { users: number };
};

export default function RoleWorkspace({ roles: initialRoles, permissions, editable }: {
  roles: Role[];
  permissions: Permission[];
  editable: boolean;
}) {
  const [roles, setRoles] = useState(initialRoles);
  const [rolesLoading, setRolesLoading] = useState(false);
  const [dirty, setDirty] = useState(false);
  const requestId = useRef(0);
  const [selectedRole, setSelectedRole] = useState<{
    id: string;
    permissions: Permission[];
    pauseLimit: number | null;
    approvalRequired: boolean; resumeApprovalRequired: boolean;
  } | null>(null);

  // UI state
  const [search, setSearch] = useState("");
  const [showRoleModal, setShowRoleModal] = useState(false);
  const [editingRole, setEditingRole] = useState<Role | null>(null);
  const [formRole, setFormRole] = useState<{
    name: string;
    description?: string;
  }>({
    name: "",
    description: "",
  });
  const [submittingRole, setSubmittingRole] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState<{
    open: boolean;
    role: Role | null;
  }>({ open: false, role: null });

  const hasAutoSelected = useRef(false);
  const loadRoles = async () => {
    try {
      setRolesLoading(true);
      const res = await fetch("/api/roles", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Failed to load roles");
      setRoles(Array.isArray(data.data) ? data.data : []);
    } catch (e: any) {
      toast.error(e.message || "Failed to load roles");
    } finally {
      setRolesLoading(false);
    }
  };

  const loadRolePermissions = async (roleId: string) => {
    if (dirty || roleId === selectedRole?.id) return;
    const request = ++requestId.current;
    setSelectedRole(null);
    try {
      const res = await fetch(`/api/role-permissions/${roleId}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok)
        throw new Error(data?.error || "Failed to load role permissions");
      if (request !== requestId.current) return;
      setSelectedRole({
        id: roleId,
        permissions: data.permissions, pauseLimit: data.pauseLimit, resumeApprovalRequired: data.resumeApprovalRequired ?? data.approvalRequired ?? true, approvalRequired: data.approvalRequired ?? true,
      });
    } catch (e: any) {
      toast.error(e.message || "Failed to load role permissions");
    }
  };

  // ✅ Auto-select Admin (or first role) once roles are loaded
  useEffect(() => {
    if (hasAutoSelected.current) return;
    if (!roles || roles.length === 0) return;
    if (selectedRole) return;

    const adminLike = roles.find(
      (r) =>
        r.name?.toLowerCase() === "admin" ||
        r.id?.toLowerCase() === "admin" ||
        r.name?.toLowerCase() === "administrator",
    );
    const pick = adminLike ?? roles[0];
    if (pick?.id) {
      hasAutoSelected.current = true;
      loadRolePermissions(pick.id);
    }
  }, [roles, selectedRole]);

  // ---------------- CRUD: Roles ----------------
  const openCreateRole = () => {
    setEditingRole(null);
    setFormRole({ name: "", description: "" });
    setShowRoleModal(true);
  };

  const openEditRole = (role: Role) => {
    setEditingRole(role);
    setFormRole({ name: role.name, description: role.description || "" });
    setShowRoleModal(true);
  };

  const submitRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingRole(true);
    try {
      if (editingRole) {
        // UPDATE
        const res = await fetch(`/api/roles/${editingRole.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: formRole.name,
            description: formRole.description,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || "Failed to update role");

        toast.success("Role updated");
      } else {
        // CREATE (server auto-generates id)
        const res = await fetch("/api/roles", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: formRole.name,
            description: formRole.description,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error || "Failed to create role");

        toast.success("Role created");
      }
      setShowRoleModal(false);
      await loadRoles();
    } catch (e: any) {
      toast.error(e.message || "Role save failed");
    } finally {
      setSubmittingRole(false);
    }
  };

  const confirmDeleteRole = (role: Role) =>
    setConfirmDelete({ open: true, role });

  const doDeleteRole = async () => {
    if (!confirmDelete.role) return;
    try {
      const res = await fetch(`/api/roles/${confirmDelete.role.id}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "Failed to delete role");
      toast.success("Role deleted");
      if (selectedRole?.id === confirmDelete.role.id) setSelectedRole(null);
      await loadRoles();
    } catch (e: any) {
      toast.error(e.message || "Delete failed");
    } finally {
      setConfirmDelete({ open: false, role: null });
    }
  };

  const filteredRoles = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return roles;
    return roles.filter(
      (r) => r.name.toLowerCase().includes(q) || r.id.toLowerCase().includes(q),
    );
  }, [roles, search]);

  const selectedRoleMeta = useMemo(
    () => roles.find((r) => r.id === selectedRole?.id),
    [roles, selectedRole?.id],
  );

  return (
    <div className="p-6 bg-gray-50 min-h-screen dark:bg-muted/40">
      <Toaster position="top-right" />

      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-800 dark:text-foreground">
          Role & Permissions Management
        </h1>
        <p className="text-gray-600 dark:text-muted-foreground">
          Manage user roles and their permissions across the system
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        {/* ---------- Left: Role List ---------- */}
        <section className="lg:col-span-1 rounded-xl border bg-white shadow-sm dark:bg-card">
          <div className="p-4 border-b flex items-center justify-between">
            <div>
              <h2 className="font-semibold text-lg flex items-center gap-2">
                <Users size={18} className="text-blue-500" />
                Roles
              </h2>
              <p className="text-sm text-gray-500 dark:text-muted-foreground">
                {rolesLoading ? "Loading…" : `${roles.length} total`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                disabled={!editable}
                onClick={openCreateRole}
                className="px-3 py-2 rounded-lg bg-blue-600 text-white hover:bg-blue-700 flex items-center gap-1"
              >
                <Plus size={16} />
                <span>New</span>
              </button>
            </div>
          </div>

          <div className="p-4 border-b">
            <div className="relative">
              <Search
                className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 dark:text-muted-foreground"
                size={18}
              />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search roles…"
                className="w-full rounded-lg border pl-10 pr-3 py-2 outline-none focus:ring-2 focus:ring-blue-300"
              />
            </div>
          </div>

          <ul className="divide-y max-h-[70vh] overflow-auto">
            {rolesLoading
              ? // Skeleton for roles
                Array.from({ length: 5 }).map((_, index) => (
                  <li key={`skeleton-${index}`} className="p-4">
                    <div className="space-y-2">
                      <Skeleton className="h-5 w-32" />
                      <Skeleton className="h-4 w-48" />
                      <Skeleton className="h-3 w-24" />
                    </div>
                  </li>
                ))
              : filteredRoles.map((role) => (
                  <li
                    key={role.id}
                    className={cn(
                      "p-4 transition-colors",
                      selectedRole?.id === role.id
                        ? "bg-blue-50 border-l-4 border-l-blue-500 dark:bg-blue-950/40"
                        : "hover:bg-gray-50 dark:hover:bg-muted/40",
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <button
                        className="text-left flex-1"
                        disabled={dirty}
                        onClick={() => loadRolePermissions(role.id)}
                        title="Select to manage permissions"
                      >
                        <div
                          className={cn(
                            "text-sm font-medium",
                            selectedRole?.id === role.id
                              ? "text-blue-700 dark:text-blue-300"
                              : "text-gray-800 dark:text-foreground",
                          )}
                        >
                          {role.name.toUpperCase()}
                        </div>
                        {role.description && (
                          <div className="text-xs text-gray-500 mt-1 dark:text-muted-foreground">
                            {role.description}
                          </div>
                        )}
                        {!!role._count?.users && (
                          <div className="text-xs text-gray-500 mt-1 dark:text-muted-foreground">
                            {role._count.users} user(s)
                          </div>
                        )}
                      </button>

                      <div className="flex items-center gap-2">
                        <button
                          disabled={!editable}
                          onClick={() => openEditRole(role)}
                          className="p-1.5 rounded-md text-gray-500 hover:text-blue-600 hover:bg-blue-50 dark:text-muted-foreground dark:hover:text-blue-400 dark:hover:bg-blue-950/40"
                          title="Edit role"
                        >
                          <Edit size={16} />
                        </button>
                        <button
                          disabled={!editable || dirty || role.name === "admin" || !!role._count?.users}
                          onClick={() => confirmDeleteRole(role)}
                          className="p-1.5 rounded-md text-gray-500 hover:text-red-600 hover:bg-red-50 dark:text-muted-foreground dark:hover:text-red-400 dark:hover:bg-red-950/40"
                          title="Delete role"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>
                  </li>
                ))}

            {!rolesLoading && filteredRoles.length === 0 && (
              <li className="p-4 text-sm text-gray-500 text-center dark:text-muted-foreground">
                No roles found.
              </li>
            )}
          </ul>
        </section>

        <PermissionEditor key={selectedRole?.id ?? "empty"} roleId={selectedRole?.id}
          initial={selectedRole ?? { permissions: [], pauseLimit: null, approvalRequired: true, resumeApprovalRequired: true }}
          roleName={selectedRoleMeta?.name} editable={editable} permissions={permissions}
          onDirty={setDirty} />
      </div>

      {/* ---------- Modal: Create / Edit Role ---------- */}
      {showRoleModal && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-xl bg-white shadow-lg dark:bg-card">
            <div className="p-4 border-b flex items-center justify-between">
              <h3 className="font-semibold flex items-center gap-2">
                {editingRole ? <Edit size={18} /> : <Plus size={18} />}
                {editingRole ? "Edit Role" : "Create Role"}
              </h3>
              <button
                onClick={() => setShowRoleModal(false)}
                className="text-gray-500 hover:text-gray-700 p-1 rounded-full hover:bg-gray-100 dark:text-muted-foreground dark:hover:text-foreground dark:hover:bg-muted"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={submitRole} className="p-4 space-y-4">
              <div>
                <label className="block text-sm font-medium mb-1">
                  Role Name
                </label>
                <input
                  readOnly={editingRole?.name === "admin"}
                  value={formRole.name}
                  onChange={(e) =>
                    setFormRole((s) => ({ ...s, name: e.target.value }))
                  }
                  className="w-full rounded-lg border px-3 py-2 outline-none focus:ring-2 focus:ring-blue-300"
                  placeholder="e.g. Administrator"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium mb-1">
                  Description
                </label>
                <textarea
                  value={formRole.description}
                  onChange={(e) =>
                    setFormRole((s) => ({ ...s, description: e.target.value }))
                  }
                  className="w-full rounded-lg border px-3 py-2 outline-none focus:ring-2 focus:ring-blue-300"
                  rows={3}
                  placeholder="Describe this role's purpose and responsibilities"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  className="px-4 py-2 rounded-lg border text-gray-700 hover:bg-gray-50 dark:text-foreground dark:hover:bg-muted/40"
                  onClick={() => setShowRoleModal(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingRole}
                  className="px-4 py-2 rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1"
                >
                  {submittingRole
                    ? "Saving…"
                    : editingRole
                      ? "Save Changes"
                      : "Create Role"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDelete.open && confirmDelete.role && (
        <div className="fixed inset-0 z-50 bg-black/30 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-xl bg-white shadow-lg p-5 dark:bg-card">
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2 bg-red-100 rounded-full dark:bg-red-900/40">
                <Trash2 size={24} className="text-red-600 dark:text-red-400" />
              </div>
              <h3 className="font-semibold text-lg">Delete Role</h3>
            </div>

            <p className="text-gray-600 mb-5 dark:text-muted-foreground">
              Are you sure you want to delete the role{" "}
              <span className="font-medium">"{confirmDelete.role.name}"</span>?
              This action cannot be undone.
            </p>

            <div className="flex justify-end gap-3">
              <button
                onClick={() => setConfirmDelete({ open: false, role: null })}
                className="px-4 py-2 rounded-lg border text-gray-700 hover:bg-gray-50 dark:text-foreground dark:hover:bg-muted/40"
              >
                Cancel
              </button>
              <button
                onClick={doDeleteRole}
                className="px-4 py-2 rounded-lg bg-red-600 text-white hover:bg-red-700 flex items-center gap-1"
              >
                <Trash2 size={16} />
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
