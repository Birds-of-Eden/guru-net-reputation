// app/components/onboarding/review-info.tsx

"use client";
import { toDisplayImageUrl } from "@/lib/image-url";

import { clientNameError } from "@/lib/client-name";
import { useRef, useMemo, useState, FC, ReactNode, useCallback, memo } from "react";
import useSWR from "swr";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "sonner";
import DOMPurify from "dompurify";
import {
  Download,
  CheckCircle,
  ArrowLeft,
  User,
  Globe,
  Package,
  FileText,
  Image as ImageIcon,
  Share2,
  BookUser,
  Link as LinkIcon,
  Briefcase,
  PlusCircle,
  Calendar,
  Phone,
  Mail,
  MapPin,
  Building,
  BadgeCheck,
  Sparkles,
  Clock,
  BookOpen,
  Plus,
  Play,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/context/auth-context";

// --- TYPE DEFINITIONS ---
type AMUser = { id: string; name: string | null; email: string | null };
type SocialLink = { platform: string; url: string };
type OtherField = { category: string; title: string; data: string[] };
type ArticleTopic = { topicname: string };
type ArticleCategory = {
  category: string;
  titles: Array<{
    title: string;
    draftLink: string;
    draftStatus: "Approved" | "Pending" | "Revision";
  }>;
};

interface OnboardingData {
  name: string;
  birthdate?: string;
  company?: string;
  designation?: string;
  location?: string;
  gender?: "male" | "female" | "other";
  email?: string;
  phone?: string;
  password?: string;
  recoveryEmail?: string;
  websites?: string[];
  companywebsite?: string;
  companyaddress?: string;
  biography?: string;
  imageDrivelink?:
    | string
    | {
        driveLink?: string;
        items?: Array<{ title?: string; link?: string }>;
      }
    | Array<{ title?: string; link?: string }>;
  avatar?: string | null;
  profilePicture?: File | null;
  progress?: number;
  status?: string;
  packageId?: string;
  templateId?: string;
  startDate?: string;
  dueDate?: string;
  articleTopics?: ArticleTopic[];
  articleCategories?: ArticleCategory[];
  amId?: string;
  socialLinks?: SocialLink[];
  keywords?: string[];
  otherField?: OtherField[];
}

interface ReviewInfoProps {
  formData: OnboardingData;
  onPrevious: () => void;
  clearDraft?: () => void;
  onNameError: (message: string) => void;
}

interface InfoItemProps {
  label: string;
  value?: ReactNode;
  icon?: React.ElementType;
}

interface ReviewSectionProps {
  icon: React.ElementType;
  title: string;
  children: ReactNode;
  gradient?: string;
}

// --- COLOR SCHEME CONSTANTS ---
const COLORS = {
  primary: {
    gradient: "from-indigo-600 to-purple-600",
    light: "bg-indigo-50 dark:bg-indigo-950/40",
    medium: "bg-indigo-100 dark:bg-indigo-900/40",
    dark: "text-indigo-700 dark:text-indigo-300",
    border: "border-indigo-200 dark:border-indigo-800",
  },
  success: {
    gradient: "from-emerald-500 to-teal-600",
    light: "bg-emerald-50 dark:bg-emerald-950/40",
    dark: "text-emerald-700 dark:text-emerald-300",
    border: "border-emerald-200 dark:border-emerald-800",
  },
  warning: {
    light: "bg-amber-50 dark:bg-amber-950/40",
    dark: "text-amber-700 dark:text-amber-300",
    border: "border-amber-200 dark:border-amber-800",
  },
  neutral: {
    light: "bg-slate-50 dark:bg-muted/40",
    medium: "bg-slate-100 dark:bg-muted",
    dark: "text-slate-700 dark:text-foreground",
    border: "border-slate-200 dark:border-border",
  },
} as const;

// --- Helper: detect if text is a link ---
const isLikelyUrl = (v: string) =>
  /^https?:\/\//i.test(v) || /^[a-z0-9.-]+\.[a-z]{2,}(\/\S*)?$/i.test(v);

// --- REUSABLE SUB-COMPONENTS ---

const ReviewSectionCard: FC<ReviewSectionProps> = memo(
  ({ icon: Icon, title, children, gradient = "from-blue-50 to-indigo-50 dark:from-blue-950/40 dark:to-indigo-950/40" }) => (
    <Card className="overflow-hidden border-2 border-indigo-100 shadow-xl bg-linear-to-br from-white to-indigo-50/30 rounded-2xl hover:shadow-2xl transition-all duration-300 dark:border-indigo-800 dark:from-card dark:to-indigo-950/40">
      <CardHeader className="relative space-y-0 py-6 px-8 border-b-0">
        <div className="flex items-center gap-3 relative z-10">
          <div className="w-10 h-10 rounded-lg bg-linear-to-br from-indigo-500 to-purple-600 flex items-center justify-center shadow-lg">
            <Icon className="w-5 h-5 text-white" />
          </div>
          <CardTitle className="text-2xl font-bold text-gray-900 dark:text-foreground">
            {title}
          </CardTitle>
        </div>
      </CardHeader>
      <CardContent className="p-8 relative">{children}</CardContent>
    </Card>
  ),
);

ReviewSectionCard.displayName = "ReviewSectionCard";

const InfoItem: FC<InfoItemProps> = memo(({ label, value, icon: Icon }) => {
  if (!value) return null;

  return (
    <div className="group flex items-start gap-3 p-4 rounded-xl bg-white border-2 border-gray-200 hover:border-indigo-300 hover:shadow-lg transition-all duration-200 dark:bg-card dark:border-border dark:hover:border-indigo-700">
      {Icon && (
        <div className="p-2 bg-indigo-100 rounded-lg group-hover:bg-indigo-200 transition-colors dark:bg-indigo-900/40 dark:group-hover:bg-indigo-800/50">
          <Icon className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
        </div>
      )}
      <div className="flex-1 min-w-0">
        <span className="text-xs font-semibold text-gray-600 uppercase tracking-wide mb-1 block dark:text-muted-foreground">
          {label}
        </span>
        <span className="text-gray-900 font-medium text-base leading-relaxed wrap-break-word dark:text-foreground">
          {value}
        </span>
      </div>
    </div>
  );
});

InfoItem.displayName = "InfoItem";

const StatusBadge: FC<{ status?: string; progress?: number }> = memo(
  ({ status, progress }) => {
    if (!status) return null;

    const statusConfig = {
      active: {
        color: "bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-300 dark:border-emerald-800",
        icon: BadgeCheck,
      },
      pending: {
        color: "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/40 dark:text-amber-300 dark:border-amber-800",
        icon: Clock,
      },
      draft: {
        color: "bg-slate-100 text-slate-800 border-slate-200 dark:bg-muted dark:text-foreground dark:border-border",
        icon: FileText,
      },
      completed: {
        color: "bg-indigo-100 text-indigo-800 border-indigo-200 dark:bg-indigo-900/40 dark:text-indigo-300 dark:border-indigo-800",
        icon: CheckCircle,
      },
    };

    const config =
      statusConfig[status as keyof typeof statusConfig] || statusConfig.draft;
    const StatusIcon = config.icon;

    return (
      <Badge
        variant="outline"
        className={`${config.color} px-3 py-1.5 rounded-full font-medium`}
      >
        <StatusIcon className="w-3 h-3 mr-1.5" />
        {status.charAt(0).toUpperCase() + status.slice(1)}
        {progress !== undefined && ` • ${progress}%`}
      </Badge>
    );
  },
);

StatusBadge.displayName = "StatusBadge";

// --- MAIN COMPONENT ---

export function ReviewInfo({
  formData,
  onPrevious,
  clearDraft,
  onNameError,
}: ReviewInfoProps) {
  const submitting = useRef(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [createdClientId, setCreatedClientId] = useState<string | null>(null);
  const router = useRouter();
  const { user } = useAuth();
  const userRole = String(
    typeof user?.role === "string" ? user.role : (user?.role?.name ?? ""),
  )
    .trim()
    .toLowerCase();
  const shouldCreateDraftOnly = userRole === "am" || userRole === "am_ceo";

  // ⚡ OPTIMIZED: Use SWR for parallel fetches with automatic caching
  const jsonFetcher = async (url: string) => {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    return res.json();
  };

  // Parallel fetch #1: Package
  const { data: pkgData } = useSWR(
    formData.packageId ? `/api/packages/${formData.packageId}` : null,
    jsonFetcher,
    { revalidateOnFocus: false, dedupingInterval: 60000 },
  );

  // Parallel fetch #2: Template
  const { data: tplData } = useSWR(
    formData.templateId
      ? `/api/packages/templates/${formData.templateId}`
      : null,
    jsonFetcher,
    { revalidateOnFocus: false, dedupingInterval: 60000 },
  );

  // Parallel fetch #3: AM users
  const { data: amsData } = useSWR(
    "/api/users?role=am&limit=100",
    jsonFetcher,
    { revalidateOnFocus: false, dedupingInterval: 30000 },
  );

  // ⚡ OPTIMIZED: Memoize fetched data
  const fetchedData = useMemo(() => {
    const amsList: AMUser[] = (amsData?.users ?? amsData?.data ?? [])
      .filter((u: any) => u?.role?.name === "am")
      .map((u: any) => ({
        id: u.id,
        name: u.name ?? null,
        email: u.email ?? null,
      }));

    const foundAm = formData.amId
      ? amsList.find((u) => u.id === formData.amId)
      : null;
    const amName = foundAm
      ? foundAm.name || foundAm.email || foundAm.id
      : formData.amId || "";

    return {
      packageName: pkgData?.name || "",
      templateName: tplData?.name || "",
      amName: amName,
    };
  }, [pkgData, tplData, amsData, formData.amId]);

  const sections = useMemo(() => {
    const reviewSections = [];

    // Personal & Work Info
    reviewSections.push({
      id: "personal",
      icon: User,
      title: "Personal & Work Information",
      gradient: "from-blue-50 to-cyan-50 dark:from-blue-950/40 dark:to-cyan-950/40",
      items: [
        { label: "Full Name", value: formData.name, icon: User },
        {
          label: "Birth Date",
          value: formData.birthdate
            ? new Date(formData.birthdate).toLocaleDateString()
            : null,
          icon: Calendar,
        },
        {
          label: "Gender",
          value: formData.gender
            ? formData.gender.charAt(0).toUpperCase() + formData.gender.slice(1)
            : null,
          icon: User,
        },
        { label: "Location", value: formData.location, icon: MapPin },
        { label: "Company", value: formData.company, icon: Building },
        { label: "Designation", value: formData.designation, icon: BadgeCheck },
        {
          label: "Name Keywords",
          value:
            formData.keywords && formData.keywords.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {formData.keywords.map((keyword, index) => (
                  <Badge key={index} variant="secondary">
                    {keyword}
                  </Badge>
                ))}
              </div>
            ) : null,
          icon: User,
        },
      ].filter((item) => item.value),
    });

    // Contact & Credentials
    reviewSections.push({
      id: "contact",
      icon: BookUser,
      title: "Contact & Credentials",
      gradient: "from-emerald-50 to-teal-50 dark:from-emerald-950/40 dark:to-teal-950/40",
      items: [
        { label: "Email", value: formData.email, icon: Mail },
        { label: "Phone", value: formData.phone, icon: Phone },
        {
          label: "Password",
          value: formData.password ? "••••••••" : null,
          icon: FileText,
        },
        { label: "Recovery Email", value: formData.recoveryEmail, icon: Mail },
      ].filter((item) => item.value),
    });

    // Websites (dynamic)
    const websiteList = Array.isArray((formData as any).websites)
      ? ((formData as any).websites as string[])
      : [];

    reviewSections.push({
      id: "websites",
      icon: Globe,
      title: "Websites & Addresses",
      gradient: "from-purple-50 to-violet-50 dark:from-purple-950/40 dark:to-violet-950/40",
      items: [
        ...websiteList
          .filter((url) => typeof url === "string" && url.trim() !== "")
          .map((url: string, idx: number) => ({
            label: websiteList.length > 1 ? `Website ${idx + 1}` : "Website",
            value: url,
            icon: Globe,
          })),
        {
          label: "Company Website",
          value: formData.companywebsite,
          icon: Building,
        },
        {
          label: "Company Address",
          value: formData.companyaddress,
          icon: MapPin,
        },
      ].filter((item) => item.value),
    });

    // Article Topics (old structure - keeping for backward compatibility)
    if (formData.articleTopics && formData.articleTopics.length > 0) {
      reviewSections.push({
        id: "articles",
        icon: FileText,
        title: "Article Topics",
        gradient: "from-purple-50 to-indigo-50 dark:from-purple-950/40 dark:to-indigo-950/40",
        items: formData.articleTopics.map(
          (topic: ArticleTopic, index: number) => ({
            label: `Topic ${index + 1}`,
            value: topic.topicname,
            icon: FileText,
          }),
        ),
      });
    }

    // Article Categories (new structure)
    if (formData.articleCategories && formData.articleCategories.length > 0) {
      reviewSections.push({
        id: "articleCategories",
        icon: BookOpen,
        title: "Article Categories from CQ",
        gradient: "from-orange-50 to-red-50 dark:from-orange-950/40 dark:to-red-950/40",
        items: [],
      });
    }

    // Project Details
    reviewSections.push({
      id: "project",
      icon: Briefcase,
      title: "Project Details",
      gradient: "from-orange-50 to-amber-50 dark:from-orange-950/40 dark:to-amber-950/40",
      items: [
        {
          label: "Package",
          value: fetchedData.packageName || formData.packageId,
          icon: Package,
        },
        {
          label: "Template",
          value: fetchedData.templateName || formData.templateId,
          icon: FileText,
        },
        { label: "Account Manager", value: fetchedData.amName, icon: User },
        {
          label: "Start Date",
          value: formData.startDate
            ? new Date(formData.startDate).toLocaleDateString()
            : null,
          icon: Calendar,
        },
        {
          label: "Due Date",
          value: formData.dueDate
            ? new Date(formData.dueDate).toLocaleDateString()
            : null,
          icon: Calendar,
        },
      ].filter((item) => item.value),
    });

    return reviewSections.filter((s) => s.items.length > 0);
  }, [formData, fetchedData]);

  const groupedOther = useMemo(() => {
    const raw = formData.otherField || [];

    // Check if it's the new spreadsheet format (has sheets with id, name, columns, rows)
    if (
      raw.length > 0 &&
      raw[0] &&
      typeof raw[0] === "object" &&
      "id" in raw[0] &&
      "columns" in raw[0] &&
      "rows" in raw[0]
    ) {
      // New format: SpreadsheetData - display as sheets
      return (raw as any[])
        .filter((sheet: any) => Array.isArray(sheet?.rows))
        .map(
        (sheet: any) =>
          [
            sheet.name || "Sheet",
            sheet.rows.map((row: string[], idx: number) => ({
              title: `Row ${idx + 1}`,
              data: row,
            })) as OtherField[],
          ] as const,
      );
    }

    // Old format: OtherField[] - group by category
    const map = new Map<string, OtherField[]>();
    for (const it of raw) {
      const cat = (it?.category || "General").trim() || "General";
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat)!.push(it);
    }
    // sort by category A→Z and item title A→Z
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(
        ([cat, items]) =>
          [
            cat,
            items.sort((x, y) => (x.title || "").localeCompare(y.title || "")),
          ] as const,
      );
  }, [formData.otherField]);

  const avatarPreviewUrl = useMemo(() => {
    if (formData.profilePicture instanceof File) {
      return URL.createObjectURL(formData.profilePicture);
    }
    return toDisplayImageUrl(formData.avatar) || null;
  }, [formData.profilePicture, formData.avatar]);

  const handleDownload = () => {
    const dataStr = JSON.stringify(formData, null, 2);
    const dataBlob = new Blob([dataStr], { type: "application/json" });
    const url = URL.createObjectURL(dataBlob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `client-data-${formData.name}-${
      new Date().toISOString().split("T")[0]
    }.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    toast.success("Data downloaded successfully!");
  };

  const handleSubmit = async () => {
    if (submitting.current || isSubmitted) return;
    submitting.current = true;
    setIsSaving(true);
    try {
      const { profilePicture, ...restOfData } = formData;
      const clientRes = await fetch("/api/clients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...restOfData,
          templateId: formData.templateId,
          ...(shouldCreateDraftOnly ? { status: "draft" } : {}),
        }),
      });

      const clientResult = await clientRes.json();
      if (!clientRes.ok) {
        const message = clientNameError(clientRes.status, clientResult);
        if (message) onNameError(message);
        else toast.error(clientResult.error || "Failed to create client.");
        return;
      }
      toast.success(
        shouldCreateDraftOnly
          ? "Draft client created successfully!"
          : "Client created successfully!",
      );

      const createdClientId: string =
        clientResult?.id ?? clientResult?.client?.id ?? clientResult?.data?.id;

      // persist for post-submit actions
      setCreatedClientId(createdClientId || null);

      if (!shouldCreateDraftOnly && formData.templateId && createdClientId) {
        const assignmentRes = await fetch("/api/assignments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            templateId: formData.templateId,
            clientId: createdClientId,
            status: shouldCreateDraftOnly ? "pending" : "active",
            createTasks: !shouldCreateDraftOnly,
          }),
        });

        if (assignmentRes.ok) {
          toast.success(
            shouldCreateDraftOnly
              ? "Template linked successfully without creating tasks."
              : "Template assigned successfully!",
          );
        } else {
          toast.warning("Client created but template assignment failed.");
        }
      }

      // Clear draft on successful submission
      if (clearDraft) {
        clearDraft();
      }

      setIsSubmitted(true);
    } catch (err) {
      console.error(err);
      toast.error("An unexpected error occurred during submission.");
    } finally {
      submitting.current = false;
      setIsSaving(false);
    }
  };

  if (isSubmitted) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center px-4 py-12 font-[Inter] text-slate-800 dark:bg-card dark:text-foreground">
        <div className="text-center max-w-md mx-auto space-y-8">
          {/* Minimal Icon Container */}
          <div className="flex justify-center mb-6">
            <div className="w-24 h-24 flex items-center justify-center rounded-full border-2 border-green-500 bg-green-50 dark:bg-green-950/40">
              <CheckCircle className="h-16 w-16 text-green-600 dark:text-green-400" />
            </div>
          </div>

          <div className="space-y-3">
            {/* Simplified Title */}
            <h2 className="text-4xl font-bold tracking-tight text-slate-900 dark:text-foreground">
              Submission Successful!
            </h2>
            <p className="text-lg text-slate-600 leading-relaxed dark:text-muted-foreground">
              Thank you for completing the onboarding process. Your client
              information has been saved successfully.
            </p>
          </div>

          {/* Enhanced Action Buttons */}
          <div className="pt-8 flex flex-col gap-6 justify-center items-center">
            {/* Primary Actions Row */}
            <div className="flex flex-wrap gap-4 justify-center">
              <button
                onClick={() => router.push("/admin")}
                className="group relative inline-flex items-center justify-center px-6 py-3 text-sm font-semibold rounded-xl text-white bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-700 hover:to-indigo-800 transition-all duration-300 shadow-lg hover:shadow-indigo-500/25 hover:scale-[1.02] active:scale-[0.98]"
              >
                <ArrowLeft className="w-4 h-4 mr-2 transition-transform group-hover:-translate-x-1" />
                Back to Dashboard
              </button>

              <button
                onClick={() => router.push("/admin/clients/onboarding")}
                className="group relative inline-flex items-center justify-center px-6 py-3 text-sm font-semibold rounded-xl text-white bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 transition-all duration-300 shadow-lg hover:shadow-emerald-500/25 hover:scale-[1.02] active:scale-[0.98]"
              >
                <Plus className="w-4 h-4 mr-2 transition-transform group-hover:rotate-90" />
                Add Another Client
              </button>
            </div>

            {/* Secondary Actions Row */}
            <div className="flex flex-wrap gap-4 justify-center">
              <button
                onClick={() =>
                  createdClientId
                    ? router.push(`/${userRole}/clients/${createdClientId}`)
                    : undefined
                }
                disabled={!createdClientId}
                className="group relative inline-flex items-center justify-center px-6 py-3 text-sm font-semibold rounded-xl text-indigo-700 bg-indigo-50 border-2 border-indigo-200 hover:bg-indigo-100 hover:border-indigo-300 transition-all duration-300 hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100 dark:text-indigo-300 dark:bg-indigo-950/40 dark:border-indigo-800 dark:hover:bg-indigo-900/40 dark:hover:border-indigo-700"
              >
                <User className="w-4 h-4 mr-2 transition-transform group-hover:scale-110" />
                View Client Profile
              </button>

              <button
                onClick={() =>
                  createdClientId
                    ? router.push(
                        `/admin/distribution/client-agent/${createdClientId}`,
                      )
                    : undefined
                }
                disabled={!createdClientId}
                className="group relative inline-flex items-center justify-center px-6 py-3 text-sm font-semibold rounded-xl text-white bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-700 hover:to-purple-700 transition-all duration-300 shadow-lg hover:shadow-violet-500/25 hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
              >
                <Play className="w-4 h-4 mr-2 transition-transform group-hover:translate-x-0.5" />
                Start Task
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      {/* Header Section */}
      <div className="text-center space-y-4">
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-linear-to-br from-indigo-500 to-purple-500 shadow-lg mb-4">
          <Sparkles className="w-8 h-8 text-white" />
        </div>
        <h1 className="text-4xl font-bold bg-linear-to-r from-indigo-600 via-purple-600 to-violet-600 bg-clip-text text-transparent dark:from-indigo-400 dark:via-purple-400 dark:to-violet-400">
          Review & Confirm
        </h1>
        <p className="text-gray-600 text-lg max-w-2xl mx-auto leading-relaxed dark:text-muted-foreground">
          Please review all the information below carefully. This will be used
          to create the client profile and assign the template.
        </p>
      </div>

      {/* Main Content Grid */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Left Column - Form Sections */}
        <div className="space-y-6">
          {sections.map((section) => (
            <ReviewSectionCard
              key={section.id}
              icon={section.icon}
              title={section.title}
              gradient={section.gradient}
            >
              <div className="space-y-3">
                {section.items.map((item, idx) => (
                  <InfoItem key={idx} {...item} />
                ))}
              </div>
            </ReviewSectionCard>
          ))}
        </div>

        {/* Right Column - Additional Content */}
        <div className="space-y-6">
          {/* Social Links */}
          {formData.socialLinks && formData.socialLinks.length > 0 && (
            <ReviewSectionCard
              icon={Share2}
              title="Social Media Profiles"
              gradient="from-rose-50 to-pink-50 dark:from-rose-950/40 dark:to-pink-950/40"
            >
              <div className="space-y-3">
                {formData.socialLinks.map(
                  (link, index) =>
                    link.url && (
                      <div
                        key={index}
                        className="flex items-center gap-3 p-3 bg-white rounded-xl border border-slate-200 hover:shadow-md transition-shadow dark:bg-card dark:border-border"
                      >
                        <Badge
                          variant="secondary"
                          className="font-medium bg-slate-100 text-slate-700 border-slate-200 px-3 py-1.5 dark:bg-muted dark:text-foreground dark:border-border"
                        >
                          {link.platform}
                        </Badge>
                        <a
                          href={link.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-indigo-600 hover:text-indigo-800 hover:underline truncate flex-1 text-sm font-medium dark:text-indigo-400 dark:hover:text-indigo-300"
                        >
                          {link.url.replace(/^https?:\/\//, "")}
                        </a>
                      </div>
                    ),
                )}
              </div>
            </ReviewSectionCard>
          )}

          {/* Additional Information */}
          {groupedOther.length > 0 && (
            <ReviewSectionCard
              icon={PlusCircle}
              title="Additional Information"
              gradient="from-violet-50 to-purple-50 dark:from-violet-950/40 dark:to-purple-950/40"
            >
              <div className="space-y-6">
                {groupedOther.map(([category, items]) => (
                  <div
                    key={category}
                    className="rounded-2xl border border-slate-200 overflow-hidden dark:border-border"
                  >
                    {/* Category header */}
                    <div className="px-4 py-2 bg-slate-50 flex items-center justify-between dark:bg-muted/40">
                      <span className="font-semibold text-slate-800 dark:text-foreground">
                        {category}
                      </span>
                      <Badge variant="secondary">
                        {items.reduce((n, it) => n + (it.data?.length || 0), 0)}{" "}
                        items
                      </Badge>
                    </div>

                    {/* Category body */}
                    <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
                      {items.map((item, idx) => (
                        <div
                          key={idx}
                          className="p-4 bg-white rounded-xl border border-slate-200 dark:bg-card dark:border-border"
                        >
                          <div className="flex items-center justify-between mb-2">
                            <p className="font-semibold text-slate-800 text-sm dark:text-foreground">
                              {item.title || "(Untitled)"}
                            </p>
                            <Badge variant="outline">
                              {item.data?.length || 0}
                            </Badge>
                          </div>

                          <ul className="space-y-2">
                            {(item.data || []).map((val, i) => {
                              const v = String(val || "").trim();
                              if (!v) return null;

                              // clickable links
                              if (isLikelyUrl(v)) {
                                const href = /^https?:\/\//i.test(v)
                                  ? v
                                  : `https://${v}`;
                                return (
                                  <li
                                    key={i}
                                    className="flex items-start justify-between gap-2"
                                  >
                                    <a
                                      href={href}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-start gap-2 rounded-lg px-3 py-1.5 border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 break-all w-full dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300 dark:hover:bg-blue-900/40"
                                      title={v}
                                    >
                                      <LinkIcon className="h-4 w-4 shrink-0 mt-0.5" />
                                      <span className="wrap-break-word">
                                        {v}
                                      </span>
                                    </a>
                                  </li>
                                );
                              }

                              // plain text
                              return (
                                <li
                                  key={i}
                                  className="text-slate-700 text-sm whitespace-pre-wrap wrap-break-word dark:text-foreground"
                                >
                                  {v}
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </ReviewSectionCard>
          )}

          {/* Biography */}
          {formData.biography && (
            <ReviewSectionCard
              icon={FileText}
              title="Biography"
              gradient="from-cyan-50 to-blue-50 dark:from-cyan-950/40 dark:to-blue-950/40"
            >
              <div
                className="text-slate-700 leading-relaxed text-base bg-white p-4 rounded-xl border border-slate-200 prose max-w-none dark:text-foreground dark:bg-card dark:border-border"
                dangerouslySetInnerHTML={{
                  __html: DOMPurify.sanitize(formData.biography, {
                    USE_PROFILES: { html: true },
                  }),
                }}
              />
            </ReviewSectionCard>
          )}

          {/* Assets & Images */}
          {(avatarPreviewUrl || formData.imageDrivelink) && (
            <ReviewSectionCard
              icon={ImageIcon}
              title="Image Drive Link"
              gradient="from-amber-50 to-orange-50 dark:from-amber-950/40 dark:to-orange-950/40"
            >
              <div className="space-y-4">
                {avatarPreviewUrl && (
                  <div className="text-center">
                    <h4 className="text-sm font-medium text-slate-600 mb-3 dark:text-muted-foreground">
                      Profile Picture
                    </h4>
                    <div className="inline-flex p-2 bg-white rounded-2xl shadow-sm border border-slate-200 dark:bg-card dark:border-border">
                      <img
                        src={avatarPreviewUrl}
                        alt="Profile preview"
                        className="h-20 w-20 rounded-xl object-cover shadow-md"
                      />
                    </div>
                  </div>
                )}
                {(() => {
                  const raw = formData.imageDrivelink as any;
                  const driveLink =
                    typeof raw === "string"
                      ? raw
                      : Array.isArray(raw)
                        ? ""
                        : raw?.driveLink || "";
                  const items = Array.isArray(raw)
                    ? raw
                    : Array.isArray(raw?.items)
                      ? raw.items
                      : [];

                  if (!driveLink && items.length === 0) return null;

                  return (
                    <div className="space-y-3">
                      {driveLink && (
                        <div>
                          <h4 className="text-sm font-medium text-slate-600 mb-2 dark:text-muted-foreground">
                            Image Gallery
                          </h4>
                          <a
                            href={driveLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-2 text-indigo-600 hover:text-indigo-800 hover:underline font-medium bg-white p-3 rounded-xl border border-slate-200 w-full dark:text-indigo-400 dark:hover:text-indigo-300 dark:bg-card dark:border-border"
                          >
                            <LinkIcon className="h-4 w-4 shrink-0" />
                            <span className="truncate text-sm">
                              {driveLink}
                            </span>
                          </a>
                        </div>
                      )}

                      {items.length > 0 && (
                        <div>
                          <h4 className="text-sm font-medium text-slate-600 mb-2 dark:text-muted-foreground">
                            Added Links
                          </h4>
                          <ul className="space-y-2">
                            {items.map((item: any, idx: number) => (
                              <li
                                key={`${item?.link || "link"}-${idx}`}
                                className="flex items-start gap-2 bg-white border border-slate-200 rounded-lg p-3 dark:bg-card dark:border-border"
                              >
                                <LinkIcon className="h-4 w-4 text-indigo-600 mt-0.5 dark:text-indigo-400" />
                                <div className="flex-1 min-w-0">
                                  <p className="text-sm font-semibold text-slate-800 truncate dark:text-foreground">
                                    {item?.title || "(Untitled)"}
                                  </p>
                                  {item?.link && (
                                    <a
                                      href={item.link}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="text-xs text-indigo-600 hover:underline break-all dark:text-indigo-400"
                                    >
                                      {item.link}
                                    </a>
                                  )}
                                </div>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            </ReviewSectionCard>
          )}
        </div>
      </div>

      {/* Article Categories from CQ - Full Width */}
      {formData.articleCategories && formData.articleCategories.length > 0 && (
        <ReviewSectionCard
          icon={BookOpen}
          title="Article Categories from CQ"
          gradient="from-orange-50 to-red-50 dark:from-orange-950/40 dark:to-red-950/40"
        >
          <div className="space-y-4">
            {formData.articleCategories.map((category, catIdx) => (
              <div
                key={catIdx}
                className="bg-white rounded-xl border-2 border-orange-200 p-5 dark:bg-card dark:border-orange-800"
              >
                <h3 className="text-lg font-bold text-orange-700 mb-4 flex items-center gap-2 dark:text-orange-300">
                  <FileText className="w-5 h-5" />
                  {category.category}
                  <Badge variant="secondary" className="ml-2">
                    {category.titles.length}{" "}
                    {category.titles.length === 1 ? "title" : "titles"}
                  </Badge>
                </h3>
                <div className="space-y-3 ml-6">
                  {category.titles.map((title, titleIdx) => (
                    <div
                      key={titleIdx}
                      className="bg-orange-50 rounded-lg p-4 border border-orange-200 dark:bg-orange-950/40 dark:border-orange-800"
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex-1">
                            <p className="font-semibold text-slate-900 dark:text-foreground">
                              {title.title}
                            </p>
                          </div>
                          <Badge
                            className={
                              title.draftStatus === "Approved"
                                ? "bg-green-100 text-green-800 border-green-200 dark:bg-green-900/40 dark:text-green-300 dark:border-green-800"
                                : title.draftStatus === "Revision"
                                  ? "bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-900/40 dark:text-amber-300 dark:border-amber-800"
                                  : "bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-900/40 dark:text-blue-300 dark:border-blue-800"
                            }
                          >
                            {title.draftStatus}
                          </Badge>
                        </div>
                        {title.draftLink && (
                          <a
                            href={title.draftLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-2 text-indigo-600 hover:text-indigo-800 hover:underline text-sm dark:text-indigo-400 dark:hover:text-indigo-300"
                          >
                            <LinkIcon className="h-3 w-3" />
                            {title.draftLink}
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </ReviewSectionCard>
      )}

      {/* Action Buttons */}
      <div className="flex flex-col sm:flex-row justify-between items-center gap-4 pt-8">
        <Button
          variant="outline"
          onClick={onPrevious}
          disabled={isSaving}
          className="px-8 py-6 text-lg font-semibold border-2 hover:bg-linear-to-r hover:from-indigo-50 hover:to-purple-50 hover:text-indigo-700 hover:border-indigo-400 transition-all duration-200 rounded-xl dark:hover:from-indigo-950/40 dark:hover:to-purple-950/40 dark:hover:text-indigo-300"
        >
          <ArrowLeft className="w-5 h-5 mr-2" />
          Back to Previous
        </Button>

        <div className="flex items-center gap-3">
          <Button
            onClick={handleDownload}
            variant="outline"
            className="px-6 py-6 text-base font-semibold border-2 hover:bg-gray-50 transition-all duration-200 rounded-xl dark:hover:bg-muted/40"
          >
            <Download className="w-5 h-5 mr-2" />
            Download
          </Button>

          <Button
            onClick={handleSubmit}
            disabled={isSaving}
            className="px-8 py-6 text-lg font-semibold bg-linear-to-r from-indigo-600 via-purple-600 to-violet-600 hover:from-indigo-700 hover:via-purple-700 hover:to-violet-700 text-white shadow-xl hover:shadow-2xl disabled:opacity-50 disabled:cursor-not-allowed rounded-xl transform hover:scale-105 transition-all duration-200"
          >
            {isSaving ? (
              <>
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin mr-2 dark:border-border" />
                Creating Client...
              </>
            ) : (
              <>
                <CheckCircle className="w-5 h-5 mr-2" />
                Confirm & Create Client
              </>
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
