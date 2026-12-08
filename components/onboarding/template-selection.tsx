// @ts-nocheck
// components/onboarding/template-selection.tsx

"use client";

import { useState, useMemo } from "react";
import useSWR from "swr";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  CheckCircle,
  Sparkles,
  FileText,
  Layers,
  TrendingUp,
  Star,
  Users,
  Eye,
} from "lucide-react";
import type { StepProps } from "@/types/onboarding";
import { toast } from "sonner";
import { TemplateViewModal } from "@/components/package/Template-View-Modal";
import { useAuth } from "@/context/auth-context";
import {
  getTemplateStatusLabel,
  normalizeTemplateStatus,
} from "@/lib/template-status";

interface Template {
  id: string;
  name: string;
  description: string;
  status: string;
  packageId: string;
  sitesAssets?: any[];
  templateTeamMembers?: any[];
  _count?: {
    sitesAssets: number;
    templateTeamMembers: number;
  };
}

export function TemplateSelection({
  formData,
  updateFormData,
  onNext,
  onPrevious,
}: StepProps) {
  const { user } = useAuth();
  const [viewingTemplate, setViewingTemplate] = useState<Template | null>(null);
  const userRole = String(
    typeof user?.role === "string" ? user.role : user?.role?.name ?? ""
  )
    .trim()
    .toLowerCase();
  const canUseDraftTemplates = userRole === "am" || userRole === "am_ceo";

  // ⚡ OPTIMIZED: Use SWR for automatic caching
  const jsonFetcher = async (url: string) => {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error("Failed to fetch");
    return res.json();
  };

  const swrKey = useMemo(() => {
    if (!formData.packageId) return null;
    return `/api/zisanpackages/${formData.packageId}/templates?onboarding=true`;
  }, [formData.packageId]);

  const { data: templates = [], isLoading: loading, isValidating, error } = useSWR<Template[]>(
    swrKey,
    jsonFetcher,
    {
      revalidateOnMount: true,
      dedupingInterval: 0,
      onError: (err) => {
        console.error("Error fetching templates:", err);
        toast.error("Something went wrong while fetching templates");
      },
    }
  );

  // Show error if no package selected
  if (!formData.packageId && !loading) {
    toast.error("Please select a package first");
  }

  const availableTemplates = useMemo(
    () =>
      templates.filter(
        (template) =>
          canUseDraftTemplates
            ? ["approved", "draft"].includes(
                normalizeTemplateStatus(template.status),
              )
            : normalizeTemplateStatus(template.status) === "approved",
      ),
    [canUseDraftTemplates, templates],
  );

  const selectedTemplate = availableTemplates.some(({ id }) => id === formData.templateId)
    ? formData.templateId
    : "";
  const canSelect = !isValidating && !error;

  const handleTemplateSelect = (templateId: string) => {
    if (!canSelect || !availableTemplates.some(({ id }) => id === templateId)) return;
    updateFormData({ templateId });
    toast.success("Template selected successfully!");
  };

  const getStatusColor = (status: string) => {
    switch (normalizeTemplateStatus(status)) {
      case "approved":
        return "bg-green-100 text-green-800 border-green-200 dark:bg-green-900/40 dark:text-green-300 dark:border-green-800";
      case "draft":
        return "bg-yellow-100 text-yellow-800 border-yellow-200 dark:bg-yellow-900/40 dark:text-yellow-300 dark:border-yellow-800";
      case "requested":
        return "bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-900/40 dark:text-blue-300 dark:border-blue-800";
      case "rejected":
        return "bg-red-100 text-red-800 border-red-200 dark:bg-red-900/40 dark:text-red-300 dark:border-red-800";
      default:
        return "bg-gray-100 text-gray-800 border-gray-200 dark:bg-muted dark:text-foreground dark:border-border";
    }
  };

  if (loading) {
    return (
      <div className="space-y-8 animate-in fade-in duration-500">
        <div className="text-center space-y-4">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-linear-to-br from-purple-500 to-pink-500 shadow-lg mb-4 animate-pulse">
            <FileText className="w-8 h-8 text-white" />
          </div>
          <h1 className="text-4xl font-bold bg-linear-to-r from-purple-600 via-fuchsia-600 to-pink-600 bg-clip-text text-transparent dark:from-purple-400 dark:via-fuchsia-400 dark:to-pink-400">
            Select Template
          </h1>
          <p className="text-gray-600 text-lg dark:text-muted-foreground">
            Loading available templates for your package...
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {[1, 2, 3, 4].map((i) => (
            <Card key={i} className="relative overflow-hidden">
              <CardHeader>
                <Skeleton className="h-6 w-3/4" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-2/3" />
              </CardHeader>
              <CardContent>
                <div className="flex justify-between items-center">
                  <Skeleton className="h-6 w-16" />
                  <Skeleton className="h-8 w-20" />
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8 animate-in fade-in duration-500">
      {/* Header */}
      <div className="text-center space-y-4">
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-linear-to-br from-purple-500 to-pink-500 shadow-lg mb-4">
          <FileText className="w-8 h-8 text-white" />
        </div>
        <h1 className="text-4xl font-bold bg-linear-to-r from-purple-600 via-fuchsia-600 to-pink-600 bg-clip-text text-transparent dark:from-purple-400 dark:via-fuchsia-400 dark:to-pink-400">
          Select Your Template
        </h1>
        <p className="text-gray-600 text-lg max-w-2xl mx-auto dark:text-muted-foreground">
          Choose a template that perfectly aligns with your project requirements
          and business goals.
        </p>
      </div>

      {availableTemplates.length === 0 ? (
        <div className="text-center py-16">
          <div className="mx-auto w-32 h-32 bg-linear-to-br from-purple-100 via-fuchsia-100 to-pink-100 rounded-3xl flex items-center justify-center mb-6 shadow-xl dark:from-purple-900/40 dark:via-fuchsia-900/40 dark:to-pink-900/40">
            <FileText className="w-16 h-16 text-purple-600 dark:text-purple-400" />
          </div>
          <h3 className="text-2xl font-bold text-gray-900 mb-3 dark:text-foreground">
            No Templates Available
          </h3>
          <p className="text-gray-600 text-lg max-w-md mx-auto dark:text-muted-foreground">
            {error
              ? "Unable to load templates. Try again or return to the package step."
              : canUseDraftTemplates
                ? "There are no unused approved or draft templates for this package."
                : "There are no unused approved templates for this package."}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
          {availableTemplates.map((template, index) => {
            const isCustomized = template.description?.includes(
              "Custom template for client:"
            );

            return (
              <Card
                key={template.id}
                className={`relative overflow-hidden cursor-pointer transition-all duration-500 group ${
                  selectedTemplate === template.id
                    ? isCustomized
                      ? "ring-4 ring-purple-500 shadow-2xl scale-105 bg-linear-to-br from-purple-100 via-pink-100 to-purple-100 dark:from-purple-900/40 dark:via-pink-900/40 dark:to-purple-900/40"
                      : "ring-4 ring-blue-500 shadow-2xl scale-105 bg-linear-to-br from-blue-50 via-indigo-50 to-blue-50 dark:from-blue-950/40 dark:via-indigo-950/40 dark:to-blue-950/40"
                    : isCustomized
                    ? "hover:shadow-xl hover:-translate-y-2 bg-linear-to-br from-purple-50 to-pink-50 border-2 border-purple-200 dark:from-purple-950/40 dark:to-pink-950/40 dark:border-purple-800"
                    : "hover:shadow-xl hover:-translate-y-2 bg-white border-2 border-blue-200 dark:bg-card dark:border-blue-800"
                }`}
                onClick={() => handleTemplateSelect(template.id)}
                style={{ animationDelay: `${index * 100}ms` }}
              >
                {/* View Button */}
                <div className="absolute top-4 right-4 z-10">
                  <Button
                    variant="outline"
                    size="sm"
                    className="border-blue-200 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-600 transition-all duration-200 bg-white/70 backdrop-blur-sm rounded-full shadow-md px-2.5 py-1.5 dark:border-blue-800 dark:hover:border-blue-700 dark:hover:bg-blue-950/40 dark:hover:text-blue-400 dark:bg-card/70"
                    onClick={(e) => {
                      e.stopPropagation();
                      setViewingTemplate(template);
                    }}
                  >
                    <Eye className="w-4 h-4" />
                  </Button>
                </div>

                {/* Selection Badge */}
                {selectedTemplate === template.id && (
                  <div className="absolute top-4 left-4 z-10 animate-in zoom-in duration-300">
                    <div
                      className={`rounded-full p-2 shadow-lg ${
                        isCustomized
                          ? "bg-linear-to-br from-purple-500 to-pink-600"
                          : "bg-linear-to-br from-blue-500 to-indigo-600"
                      }`}
                    >
                      <CheckCircle className="w-6 h-6 text-white" />
                    </div>
                  </div>
                )}

                <CardHeader className="pb-4 pt-10">
                  <div className="flex items-start gap-3 mb-3">
                    <div
                      className={`w-12 h-12 rounded-xl flex items-center justify-center shadow-lg group-hover:scale-110 transition-transform duration-300 ${
                        isCustomized
                          ? "bg-linear-to-br from-purple-500 to-pink-600"
                          : "bg-linear-to-br from-blue-500 to-indigo-600"
                      }`}
                    >
                      {isCustomized ? (
                        <Sparkles className="w-6 h-6 text-white" />
                      ) : (
                        <Layers className="w-6 h-6 text-white" />
                      )}
                    </div>
                    <div className="flex-1">
                      <CardTitle
                        className={`text-xl font-bold mb-2 transition-colors ${
                          isCustomized
                            ? "text-purple-900 group-hover:text-purple-600 dark:text-purple-300 dark:group-hover:text-purple-400"
                            : "text-gray-900 group-hover:text-blue-600 dark:text-foreground dark:group-hover:text-blue-400"
                        }`}
                      >
                        {template.name}
                      </CardTitle>
                      <Badge
                        variant="outline"
                        className={`text-xs font-semibold ${getStatusColor(
                          template.status
                        )}`}
                      >
                        {getTemplateStatusLabel(template.status)}
                      </Badge>
                    </div>
                  </div>
                  <CardDescription
                    className={`text-sm ${
                      isCustomized ? "text-purple-700 dark:text-purple-300" : "text-blue-700 dark:text-blue-300"
                    } line-clamp-2`}
                  >
                    {template.description ||
                      "A template designed to meet your project needs."}
                  </CardDescription>
                </CardHeader>

                <CardContent className="pt-0 pb-6">
                  <div className="flex items-center gap-3 mb-5">
                    {template._count?.sitesAssets && (
                      <div className="flex items-center gap-1.5 px-3 py-1.5 bg-purple-100 text-purple-700 rounded-lg text-xs font-semibold dark:bg-purple-900/40 dark:text-purple-300">
                        <TrendingUp className="w-3.5 h-3.5" />
                        <span>{template._count.sitesAssets} Assets</span>
                      </div>
                    )}
                    {template._count?.templateTeamMembers && (
                      <div className="flex items-center gap-1.5 px-3 py-1.5 bg-pink-100 text-pink-700 rounded-lg text-xs font-semibold dark:bg-pink-900/40 dark:text-pink-300">
                        <Users className="w-3.5 h-3.5" />
                        <span>
                          {template._count.templateTeamMembers} Members
                        </span>
                      </div>
                    )}
                  </div>

                  <Button
                    disabled={!canSelect}
                    className={`w-full h-12 font-semibold transition-all duration-300 ${
                      selectedTemplate === template.id
                        ? isCustomized
                          ? "bg-linear-to-r from-purple-600 via-pink-600 to-purple-600 text-white"
                          : "bg-linear-to-r from-blue-600 via-indigo-600 to-blue-600 text-white"
                        : isCustomized
                        ? "bg-linear-to-r from-purple-50 to-pink-50 text-purple-700 border-2 border-purple-200 dark:from-purple-950/40 dark:to-pink-950/40 dark:text-purple-300 dark:border-purple-800"
                        : "bg-linear-to-r from-blue-50 to-indigo-50 text-blue-700 border-2 border-blue-200 dark:from-blue-950/40 dark:to-indigo-950/40 dark:text-blue-300 dark:border-blue-800"
                    }`}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleTemplateSelect(template.id);
                    }}
                  >
                    {selectedTemplate === template.id ? (
                      <span className="flex items-center gap-2">
                        <CheckCircle className="w-5 h-5" />
                        Selected
                      </span>
                    ) : (
                      "Select Template"
                    )}
                  </Button>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Navigation */}
      <div className="flex justify-between pt-8">
        <Button
          variant="outline"
          onClick={onPrevious}
          className="px-8 py-6 text-lg font-semibold border-2 rounded-xl"
        >
          Previous
        </Button>
        <Button
          onClick={onNext}
          disabled={!canSelect || !selectedTemplate}
          className="px-8 py-6 text-lg font-semibold bg-linear-to-r from-purple-600 via-fuchsia-600 to-pink-600 text-white rounded-xl shadow-xl disabled:opacity-50"
        >
          Continue to Next Step
        </Button>
      </div>

      {/* View Modal */}
      <TemplateViewModal
        isOpen={!!viewingTemplate}
        onClose={() => setViewingTemplate(null)}
        template={viewingTemplate}
      />
    </div>
  );
}
// @ts-nocheck
