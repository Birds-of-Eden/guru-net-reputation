// app/components/onboarding/general-info.tsx

"use client";

import type React from "react";
import { useEffect, useRef, useState } from "react";
import {
  User,
  Building2,
  MapPin,
  Calendar,
  Mail,
  Phone,
  Lock,
  Shield,
  Briefcase,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { StepProps } from "@/types/onboarding";
import DatePicker from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";
import { useUserSession } from "@/lib/hooks/use-user-session";
import { KeywordInput } from "./KeywordInput";
import { AvatarInput } from "@/components/shared/avatar-input";
import { DUPLICATE_CLIENT_NAME } from "@/lib/client-name";

type AMUser = {
  id: string;
  name: string | null;
  email: string | null;
};

export function GeneralInfo({
  formData, updateFormData, onNext, nameError, onReturnToReview,
}: StepProps) {
  // A rejected submission has already completed the intermediate steps.
  const [correctingName] = useState(!!nameError);
  const [nameCheck, setNameCheck] = useState<{
    key: string;
    status: "idle" | "checking" | "available" | "duplicate" | "error";
  }>({ key: "", status: "idle" });
  const nameRequestId = useRef(0);
  const normalizedName = (value: string) =>
    value.replace(/[\s\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+/gu, " ").trim().toLowerCase();
  const nameKey = normalizedName(formData.name || "");
  const checkingName = !!nameKey && (nameCheck.key !== nameKey || nameCheck.status === "checking");
  const duplicateName = nameCheck.key === nameKey && nameCheck.status === "duplicate";
  const nameCheckFailed = nameCheck.key === nameKey && nameCheck.status === "error";
  const visibleNameError = nameError || (duplicateName ? DUPLICATE_CLIENT_NAME : "") ||
    (nameCheckFailed ? "Could not verify this client name. Please try again." : "");

  // ----- AM fetching state -----
  const [ams, setAms] = useState<AMUser[]>([]);
  const [amsLoading, setAmsLoading] = useState<boolean>(false);
  const [amsError, setAmsError] = useState<string | null>(null);

  // ----- Session (Better Auth) -----
  const { user: sessionUser, loading: sessionLoading } = useUserSession();
  const currentUserId = sessionUser?.id ?? undefined;
  const currentUserRole = sessionUser?.role ?? undefined;
  const isAM = (currentUserRole ?? "").toLowerCase() === "am";

  useEffect(() => {
    let mounted = true;
    const loadAMs = async () => {
      try {
        setAmsLoading(true);
        setAmsError(null);

        // If your API supports role & paging, use them to minimize payloads
        const res = await fetch("/api/users?role=am&limit=100", {
          cache: "no-store",
        });
        const json = await res.json();

        // Accept both shapes: {users: [...]} (yours) or {data: [...]}
        const raw = (json?.users ?? json?.data ?? []) as any[];

        const list = raw
          .filter((u) => u?.role?.name === "am") // client-side safety guard
          .map((u) => ({
            id: u.id as string,
            name: u.name as string | null,
            email: u.email as string | null,
          }));

        if (mounted) setAms(list);
      } catch {
        if (mounted) setAmsError("Failed to load AM list");
      } finally {
        if (mounted) setAmsLoading(false);
      }
    };
    loadAMs();
    return () => {
      mounted = false;
    };
  }, []);

  // If the logged-in user is an AM, force-select their ID and keep it locked
  useEffect(() => {
    if (isAM && currentUserId && formData.amId !== currentUserId) {
      updateFormData({ amId: currentUserId });
    }
  }, [isAM, currentUserId]);

  useEffect(() => {
    const currentName = formData.name || "";
    const key = normalizedName(currentName);
    const requestId = ++nameRequestId.current;
    if (!key) {
      setNameCheck({ key: "", status: "idle" });
      return;
    }

    setNameCheck({ key, status: "checking" });
    const controller = new AbortController();
    const timeout = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ name: currentName.trim() });
        if (formData.clientId) params.set("excludeId", formData.clientId);
        const response = await fetch(`/api/clients/name-check?${params}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Name validation failed");
        const result = (await response.json()) as { exists?: boolean };
        if (requestId !== nameRequestId.current) return;
        if (typeof result.exists !== "boolean") throw new Error("Invalid name validation response");
        setNameCheck({ key, status: result.exists ? "duplicate" : "available" });
      } catch {
        if (!controller.signal.aborted && requestId === nameRequestId.current) {
          setNameCheck({ key, status: "error" });
        }
      }
    }, 400);

    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [formData.name, formData.clientId]);

  const amLabel = (u: AMUser) => {
    const n = u.name?.trim();
    const e = u.email?.trim();
    if (n && e) return `${n} (${e})`;
    return n || e || u.id;
  };

  const handleContinue = () => {
    if (nameError || checkingName || duplicateName || nameCheckFailed || nameCheck.key !== nameKey || nameCheck.status !== "available") return;
    if (correctingName && onReturnToReview) onReturnToReview();
    else onNext();
  };

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      {/* Header Section */}
      <div className="text-center space-y-4">
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-linear-to-br from-violet-500 to-fuchsia-500 shadow-lg mb-4">
          <User className="w-8 h-8 text-white" />
        </div>
        <h1 className="text-4xl font-bold bg-linear-to-r from-violet-600 via-purple-600 to-fuchsia-600 bg-clip-text text-transparent dark:from-violet-400 dark:via-purple-400 dark:to-fuchsia-400">
          General Information
        </h1>
        <p className="text-gray-600 text-lg max-w-2xl mx-auto dark:text-muted-foreground">
          Let's start with some basic information about you or your business.
        </p>
      </div>

      {/* Personal Information Card */}
      <div className="bg-linear-to-br from-white to-violet-50/30 rounded-2xl shadow-xl border border-violet-100 p-8 space-y-6 hover:shadow-2xl transition-shadow duration-300 dark:from-card dark:to-violet-950/40 dark:border-violet-800">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-lg bg-linear-to-br from-violet-500 to-fuchsia-500 flex items-center justify-center shadow-lg">
            <User className="w-5 h-5 text-white" />
          </div>
          <h2 className="text-2xl font-bold text-gray-900 dark:text-foreground">Personal Details</h2>
        </div>

        <div className="space-y-6">
          <div className="group">
            <Label
              htmlFor="name"
              className="text-sm font-semibold text-gray-700 flex items-center gap-2 dark:text-foreground"
            >
              <User className="w-4 h-4 text-violet-500" />
              Full Name *
            </Label>
            <Input
              id="name"
              autoFocus={!!visibleNameError}
              aria-invalid={!!visibleNameError}
              aria-describedby={visibleNameError ? "client-name-error" : undefined}
              value={formData.name || ""}
              onChange={(e) => {
                updateFormData({ name: e.target.value });
              }}
              placeholder="Enter your full name"
              className={`mt-2 h-12 border-2 ${visibleNameError ? "border-destructive focus:border-destructive focus:ring-destructive/20 dark:border-destructive" : "border-gray-200 focus:border-violet-500 focus:ring-violet-100 dark:border-border"} focus:ring-4 transition-all duration-200 rounded-xl`}
              required
            />
            {visibleNameError && (
              <p id="client-name-error" role="alert" className="mt-2 text-sm text-destructive">
                {visibleNameError}
              </p>
            )}
          </div>

          <KeywordInput formData={formData} updateFormData={updateFormData} />

          <div className="group">
            <Label className="text-sm font-semibold text-gray-700 mb-3 block dark:text-foreground">
              Profile Picture
            </Label>
            <AvatarInput
              value={formData.avatar ?? ""}
              onChange={(url) =>
                updateFormData({ avatar: url || undefined, profilePicture: null } as any)
              }
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="group">
              <Label
                htmlFor="birthdate"
                className="text-sm font-semibold text-gray-700 flex items-center gap-2 dark:text-foreground"
              >
                <Calendar className="w-4 h-4 text-violet-500" />
                Birth Date
              </Label>
              <div className="mt-2">
                <DatePicker
                  selected={
                    formData.birthdate ? new Date(formData.birthdate) : null
                  }
                  onChange={(date: Date | null) =>
                    updateFormData({
                      birthdate: date ? date.toISOString() : "",
                    })
                  }
                  dateFormat="MMMM d, yyyy"
                  showMonthDropdown
                  showYearDropdown
                  dropdownMode="select"
                  placeholderText="Select birth date"
                  className="w-full h-12 border-2 border-gray-200 focus:border-violet-500 focus:ring-4 focus:ring-violet-100 transition-all duration-200 rounded-xl px-4 py-2 dark:border-border"
                />
              </div>
            </div>

            <div className="group">
              <Label
                htmlFor="gender"
                className="text-sm font-semibold text-gray-700 dark:text-foreground"
              >
                Gender
              </Label>
              <select
                id="gender"
                value={formData.gender || ""}
                onChange={(e) => {
                  const value = e.target.value as
                    | ""
                    | "male"
                    | "female"
                    | "other";
                  updateFormData({ gender: value || undefined });
                }}
                className="mt-2 flex h-12 w-full rounded-xl border-2 border-gray-200 bg-white px-4 py-2 text-sm focus:border-violet-500 focus:ring-4 focus:ring-violet-100 transition-all duration-200 dark:border-border dark:bg-card"
              >
                <option disabled value="">
                  Select gender
                </option>
                <option value="male">Male</option>
                <option value="female">Female</option>
                <option value="other">Other</option>
              </select>
            </div>

            <div className="group">
              <Label
                htmlFor="location"
                className="text-sm font-semibold text-gray-700 flex items-center gap-2 dark:text-foreground"
              >
                <MapPin className="w-4 h-4 text-violet-500" />
                Location
              </Label>
              <Input
                id="location"
                value={formData.location || ""}
                onChange={(e) => updateFormData({ location: e.target.value })}
                placeholder="Enter your location"
                className="mt-2 h-12 border-2 border-gray-200 focus:border-violet-500 focus:ring-4 focus:ring-violet-100 transition-all duration-200 rounded-xl dark:border-border"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Proffessional Background Card */}
      <div className="bg-linear-to-br from-white to-blue-50/30 rounded-2xl shadow-xl border border-blue-100 p-8 space-y-6 hover:shadow-2xl transition-shadow duration-300 dark:from-card dark:to-blue-950/40 dark:border-blue-800">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-lg bg-linear-to-br from-blue-500 to-cyan-500 flex items-center justify-center shadow-lg">
            <Building2 className="w-5 h-5 text-white" />
          </div>
          <h2 className="text-2xl font-bold text-gray-900 dark:text-foreground">
            Proffessional Background
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="group">
            <Label
              htmlFor="company"
              className="text-sm font-semibold text-gray-700 flex items-center gap-2 dark:text-foreground"
            >
              <Building2 className="w-4 h-4 text-blue-500" />
              Company
            </Label>
            <Input
              id="company"
              value={formData.company || ""}
              onChange={(e) => updateFormData({ company: e.target.value })}
              placeholder="Enter your company"
              className="mt-2 h-12 border-2 border-gray-200 focus:border-blue-500 focus:ring-4 focus:ring-blue-100 transition-all duration-200 rounded-xl dark:border-border"
            />
          </div>

          <div className="group">
            <Label
              htmlFor="designation"
              className="text-sm font-semibold text-gray-700 flex items-center gap-2 dark:text-foreground"
            >
              <Briefcase className="w-4 h-4 text-blue-500" />
              Designation
            </Label>
            <Input
              id="designation"
              value={formData.designation || ""}
              onChange={(e) => updateFormData({ designation: e.target.value })}
              placeholder="Enter your designation"
              className="mt-2 h-12 border-2 border-gray-200 focus:border-blue-500 focus:ring-4 focus:ring-blue-100 transition-all duration-200 rounded-xl dark:border-border"
            />
          </div>

          <div className="group">
            <Label
              htmlFor="companyaddress"
              className="text-sm font-semibold text-gray-700 flex items-center gap-2 dark:text-foreground"
            >
              <MapPin className="w-4 h-4 text-blue-500" />
              Company Address
            </Label>
            <Input
              id="companyaddress"
              value={formData.companyaddress || ""}
              onChange={(e) =>
                updateFormData({ companyaddress: e.target.value })
              }
              placeholder="Enter company address"
              className="mt-2 h-12 border-2 border-gray-200 focus:border-blue-500 focus:ring-4 focus:ring-blue-100 transition-all duration-200 rounded-xl dark:border-border"
            />
          </div>

          <div className="group">
            <Label
              htmlFor="companywebsite"
              className="text-sm font-semibold text-gray-700 dark:text-foreground"
            >
              Company Website
            </Label>
            <Input
              id="companywebsite"
              value={formData.companywebsite || ""}
              onChange={(e) =>
                updateFormData({ companywebsite: e.target.value })
              }
              placeholder="https://company.com"
              className="mt-2 h-12 border-2 border-gray-200 focus:border-blue-500 focus:ring-4 focus:ring-blue-100 transition-all duration-200 rounded-xl dark:border-border"
              inputMode="url"
            />
          </div>
        </div>
      </div>

      {/* Account Management Card */}
      <div className="bg-linear-to-br from-white to-emerald-50/30 rounded-2xl shadow-xl border border-emerald-100 p-8 space-y-6 hover:shadow-2xl transition-shadow duration-300 dark:from-card dark:to-emerald-950/40 dark:border-emerald-800">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-lg bg-linear-to-br from-emerald-500 to-teal-500 flex items-center justify-center shadow-lg">
            <Shield className="w-5 h-5 text-white" />
          </div>
          <h2 className="text-2xl font-bold text-gray-900 dark:text-foreground">
            Account Management
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="group">
            <Label
              htmlFor="amId"
              className="text-sm font-semibold text-gray-700 dark:text-foreground"
            >
              Account Manager (AM)
            </Label>
            <Select
              value={
                isAM && currentUserId ? currentUserId : formData.amId || ""
              }
              onValueChange={(value) =>
                updateFormData({ amId: value === "__none__" ? "" : value })
              }
              disabled={isAM}
            >
              <SelectTrigger
                className="mt-2 h-12 border-2 border-gray-200 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 transition-all duration-200 rounded-xl dark:border-border"
                id="amId"
                aria-label="Select account manager"
              >
                <SelectValue
                  placeholder={
                    amsLoading
                      ? "Loading AMs..."
                      : ams.length
                        ? "Select account manager"
                        : "No AMs found"
                  }
                />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__" disabled>
                  Select Account Manager
                </SelectItem>
                {isAM && currentUserId
                  ? (() => {
                      const me = ams.find((u) => u.id === currentUserId);
                      return (
                        <SelectItem key={currentUserId} value={currentUserId}>
                          {me ? (me.name ?? me.email ?? currentUserId) : "You"}
                        </SelectItem>
                      );
                    })()
                  : ams.map((u) => (
                      <SelectItem key={u.id} value={u.id}>
                        {u.name}
                      </SelectItem>
                    ))}
              </SelectContent>
            </Select>
            {amsError && (
              <p className="text-sm text-red-600 mt-1 dark:text-red-400">{amsError}</p>
            )}
            {isAM && (
              <p className="text-xs text-gray-500 mt-1 dark:text-muted-foreground">
                As an Account Manager, this field is locked to your account.
              </p>
            )}
          </div>

          <div className="group">
            <Label
              htmlFor="status"
              className="text-sm font-semibold text-gray-700 dark:text-foreground"
            >
              Status
            </Label>
            <Select
              value={formData.status || ""}
              onValueChange={(value) => updateFormData({ status: value })}
            >
              <SelectTrigger className="mt-2 h-12 border-2 border-gray-200 focus:border-emerald-500 focus:ring-4 focus:ring-emerald-100 transition-all duration-200 rounded-xl dark:border-border">
                <SelectValue placeholder="Select status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="inactive">Inactive</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </div>

      {/* Contact Information Card */}
      <div className="bg-linear-to-br from-white to-amber-50/30 rounded-2xl shadow-xl border border-amber-100 p-8 space-y-6 hover:shadow-2xl transition-shadow duration-300 dark:from-card dark:to-amber-950/40 dark:border-amber-800">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-linear-to-br from-amber-500 to-orange-500 flex items-center justify-center shadow-lg">
              <Lock className="w-5 h-5 text-white" />
            </div>
            <h2 className="text-2xl font-bold text-gray-900 dark:text-foreground">
              Contact Information
            </h2>
          </div>
          <span className="px-4 py-1.5 bg-amber-100 text-amber-700 text-sm font-semibold rounded-full dark:bg-amber-900/40 dark:text-amber-300">
            Optional
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="group">
            <Label
              htmlFor="email"
              className="text-sm font-semibold text-gray-700 flex items-center gap-2 dark:text-foreground"
            >
              <Mail className="w-4 h-4 text-amber-500" />
              Client Email
            </Label>
            <Input
              id="email"
              type="email"
              value={formData.email || ""}
              onChange={(e) => updateFormData({ email: e.target.value })}
              placeholder="client@example.com"
              className="mt-2 h-12 border-2 border-gray-200 focus:border-amber-500 focus:ring-4 focus:ring-amber-100 transition-all duration-200 rounded-xl dark:border-border"
              autoComplete="email"
              inputMode="email"
            />
          </div>

          <div className="group">
            <Label
              htmlFor="phone"
              className="text-sm font-semibold text-gray-700 flex items-center gap-2 dark:text-foreground"
            >
              <Phone className="w-4 h-4 text-amber-500" />
              Client Phone
            </Label>
            <Input
              id="phone"
              type="tel"
              value={formData.phone || ""}
              onChange={(e) => updateFormData({ phone: e.target.value })}
              placeholder="+1XXXXXXXXX"
              className="mt-2 h-12 border-2 border-gray-200 focus:border-amber-500 focus:ring-4 focus:ring-amber-100 transition-all duration-200 rounded-xl dark:border-border"
              autoComplete="tel"
              inputMode="tel"
            />
          </div>

          <div className="group">
            <Label
              htmlFor="password"
              className="text-sm font-semibold text-gray-700 flex items-center gap-2 dark:text-foreground"
            >
              <Lock className="w-4 h-4 text-amber-500" />
              Password
            </Label>
            <Input
              id="password"
              type="password"
              value={formData.password || ""}
              onChange={(e) => updateFormData({ password: e.target.value })}
              placeholder="Set a password"
              className="mt-2 h-12 border-2 border-gray-200 focus:border-amber-500 focus:ring-4 focus:ring-amber-100 transition-all duration-200 rounded-xl dark:border-border"
              autoComplete="new-password"
            />
          </div>

          <div className="group">
            <Label
              htmlFor="recoveryEmail"
              className="text-sm font-semibold text-gray-700 flex items-center gap-2 dark:text-foreground"
            >
              <Shield className="w-4 h-4 text-amber-500" />
              Recovery Email
            </Label>
            <Input
              id="recoveryEmail"
              type="email"
              value={formData.recoveryEmail || ""}
              onChange={(e) =>
                updateFormData({ recoveryEmail: e.target.value })
              }
              placeholder="recovery@example.com"
              className="mt-2 h-12 border-2 border-gray-200 focus:border-amber-500 focus:ring-4 focus:ring-amber-100 transition-all duration-200 rounded-xl dark:border-border"
              autoComplete="email"
              inputMode="email"
            />
          </div>
        </div>
      </div>

      {/* Navigation */}
      <div className="flex justify-end pt-8">
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <div tabIndex={0}>
                <Button
                  onClick={handleContinue}
                  disabled={
                    !!nameError ||
                    checkingName ||
                    !nameKey ||
                    nameCheck.key !== nameKey ||
                    nameCheck.status !== "available" ||
                    !formData.gender ||
                    !formData.status ||
                    !formData.amId
                  }
                  className="px-8 py-6 text-lg font-semibold bg-linear-to-r from-violet-600 via-purple-600 to-fuchsia-600 hover:from-violet-700 hover:via-purple-700 hover:to-fuchsia-700 text-white rounded-xl shadow-xl hover:shadow-2xl transform hover:scale-105 transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed disabled:transform-none"
                >
                  {checkingName ? "Checking name…" : correctingName && onReturnToReview ? "Return to Review" : "Continue to Next Step"}
                  <svg
                    className="w-5 h-5 ml-2 inline-block"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M13 7l5 5m0 0l-5 5m5-5H6"
                    />
                  </svg>
                </Button>
              </div>
            </TooltipTrigger>
            {(!formData.name?.trim() ||
              !formData.gender ||
              !formData.status ||
              !formData.amId) && (
              <TooltipContent>
                <p>
                  Please fill all required fields, including Account Manager, to
                  continue.
                </p>
              </TooltipContent>
            )}
          </Tooltip>
        </TooltipProvider>
      </div>
    </div>
  );
}
