"use client";

import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Package, FileText, Calendar, AlertCircle, Tag } from "lucide-react";

interface AddPackageModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAdd: (newPackage: {
    name: string;
    description?: string;
    totalMonths?: number;
    type?: string;
  }) => void;
  isEdit?: boolean;
  isDataEntryEdit?: boolean;
  initialData?: {
    id: string;
    name: string | null;
    description?: string | null;
    totalMonths?: number | null;
    type?: string;
  };
  onUpdate?: (
    id: string,
    updatedPackage: {
      name: string;
      description?: string | null;
      totalMonths?: number | null;
      type?: string;
    }
  ) => Promise<void>;
}

export function AddPackageModal({
  isOpen,
  onClose,
  onAdd,
  isEdit = false,
  isDataEntryEdit = false,
  initialData,
  onUpdate,
}: AddPackageModalProps) {
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [totalMonths, setTotalMonths] = useState<number | "">("");
  const [type, setType] = useState<string>("INDIVIDUAL");
  const [errors, setErrors] = useState<{
    name?: string;
    totalMonths?: string;
  }>({});

  useEffect(() => {
    if (isEdit && initialData) {
      setName(initialData.name || "");
      setDescription(initialData.description || "");
      setTotalMonths(initialData.totalMonths ?? "");
      setType(initialData.type || "INDIVIDUAL");
    } else {
      setName("");
      setDescription("");
      setTotalMonths("");
      setType("INDIVIDUAL");
    }
    setErrors({});
  }, [isOpen, isEdit, initialData]);

  const validateForm = () => {
    const newErrors: { name?: string; totalMonths?: string } = {};

    if (!name.trim()) {
      newErrors.name = "Package name is required";
    } else if (name.trim().length < 2) {
      newErrors.name = "Package name must be at least 2 characters";
    }

    if (
      totalMonths !== "" &&
      (Number(totalMonths) < 1 || Number(totalMonths) > 120)
    ) {
      newErrors.totalMonths = "Months must be between 1 and 120";
    } else if (isDataEntryEdit && totalMonths !== "" && !Number.isInteger(totalMonths)) {
      newErrors.totalMonths = "Duration must be a whole number of months";
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async () => {
    if (saving || !validateForm()) {
      return;
    }

    const pkgData = {
      name: name.trim(),
      description: description.trim() || undefined,
      totalMonths: totalMonths === "" ? undefined : Number(totalMonths),
      type: type,
    };

    if (isEdit && initialData && onUpdate) {
      if (isDataEntryEdit) {
        // The parent closes this dialog only after the PUT succeeds.
        setSaving(true);
        try {
          await onUpdate(initialData.id, {
            ...pkgData,
            description: pkgData.description ?? null,
            totalMonths: pkgData.totalMonths ?? null,
          });
        } finally {
          setSaving(false);
        }
        return;
      }
      onUpdate(initialData.id, pkgData);
    } else {
      onAdd(pkgData);
    }

    // Reset form
    setName("");
    setDescription("");
    setTotalMonths("");
    setType("INDIVIDUAL");
    setErrors({});
    onClose();
  };

  const handleClose = () => {
    if (saving) return;
    setErrors({});
    onClose();
  };

  return (
    <Dialog open={isOpen} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-[480px] p-0 overflow-hidden">
        <div className="bg-linear-to-r from-blue-50 to-indigo-50 px-6 py-4 border-b border-gray-100 dark:from-blue-950/40 dark:to-indigo-950/40 dark:border-border">
          <DialogHeader className="space-y-0">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-100 dark:bg-blue-900/40">
                <Package className="h-5 w-5 text-blue-600 dark:text-blue-400" />
              </div>
              <DialogTitle className="text-xl font-semibold text-gray-900 dark:text-foreground">
                {isEdit ? "Edit Package" : "Create New Package"}
              </DialogTitle>
            </div>
            <p className="text-sm text-gray-600 mt-2 dark:text-muted-foreground">
              {isEdit
                ? "Update the package details below"
                : "Fill in the information to create a new package"}
            </p>
          </DialogHeader>
        </div>

        <div className="px-6 py-6 space-y-6">
          {/* Package Name Field */}
          <div className="space-y-2">
            <Label
              htmlFor="name"
              className="text-sm font-medium text-gray-700 flex items-center gap-2 dark:text-foreground"
            >
              <Package className="h-4 w-4" />
              Package Name *
            </Label>
            <Input
              id="name"
              disabled={saving}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (errors.name) {
                  setErrors((prev) => ({ ...prev, name: undefined }));
                }
              }}
              placeholder="Enter package name..."
              className={`transition-all duration-200 ${
                errors.name
                  ? "border-red-300 focus:border-red-500 focus:ring-red-200 dark:border-red-700"
                  : "focus:border-blue-500 focus:ring-blue-200"
              }`}
            />
            {errors.name && (
              <div className="flex items-center gap-2 text-sm text-red-600 dark:text-red-400">
                <AlertCircle className="h-4 w-4" />
                {errors.name}
              </div>
            )}
          </div>

          {/* Package Type Field */}
          <div className="space-y-2">
            <Label
              htmlFor="type"
              className="text-sm font-medium text-gray-700 flex items-center gap-2 dark:text-foreground"
            >
              <Tag className="h-4 w-4" />
              Orm Type *
            </Label>
            <Select value={type} onValueChange={setType} disabled={saving}>
              <SelectTrigger className="transition-all duration-200 focus:border-blue-500 focus:ring-blue-200">
                <SelectValue placeholder="Select package type" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="INDIVIDUAL">Individual</SelectItem>
                <SelectItem value="BUSINESS">Business</SelectItem>
                <SelectItem value="CUSTOM">Custom</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-gray-500 dark:text-muted-foreground">
              Choose the type that best describes this package
            </p>
          </div>

          {/* Description Field */}
          <div className="space-y-2">
            <Label
              htmlFor="description"
              className="text-sm font-medium text-gray-700 flex items-center gap-2 dark:text-foreground"
            >
              <FileText className="h-4 w-4" />
              Description
              <span className="text-xs text-gray-500 ml-1 dark:text-muted-foreground">(optional)</span>
            </Label>
            <Textarea
              id="description"
              disabled={saving}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe your package..."
              rows={3}
              className="resize-none transition-all duration-200 focus:border-blue-500 focus:ring-blue-200"
            />
            <p className="text-xs text-gray-500 dark:text-muted-foreground">
              {description.length}/500 characters
            </p>
          </div>

          {/* Total Months Field */}
          <div className="space-y-2">
            <Label
              htmlFor="totalMonths"
              className="text-sm font-medium text-gray-700 flex items-center gap-2 dark:text-foreground"
            >
              <Calendar className="h-4 w-4" />
              Duration (Months)
              <span className="text-xs text-gray-500 ml-1 dark:text-muted-foreground">(optional)</span>
            </Label>
            <Input
              id="totalMonths"
              disabled={saving}
              type="number"
              min="1"
              max="120"
              value={totalMonths}
              onChange={(e) => {
                const value =
                  e.target.value === "" ? "" : Number(e.target.value);
                setTotalMonths(value);
                if (errors.totalMonths) {
                  setErrors((prev) => ({ ...prev, totalMonths: undefined }));
                }
              }}
              placeholder="e.g., 12"
              className={`transition-all duration-200 ${
                errors.totalMonths
                  ? "border-red-300 focus:border-red-500 focus:ring-red-200 dark:border-red-700"
                  : "focus:border-blue-500 focus:ring-blue-200"
              }`}
            />
            {errors.totalMonths && (
              <div className="flex items-center gap-2 text-sm text-red-600 dark:text-red-400">
                <AlertCircle className="h-4 w-4" />
                {errors.totalMonths}
              </div>
            )}
            <p className="text-xs text-gray-500 dark:text-muted-foreground">
              Specify the duration in months (1-120)
            </p>
          </div>
        </div>

        <DialogFooter className="px-6 py-4 bg-gray-50 border-t border-gray-100 flex gap-3 sm:gap-3 dark:bg-muted/40 dark:border-border">
          <Button
            variant="outline"
            onClick={handleClose}
            disabled={saving}
            className="flex-1 transition-all duration-200 hover:bg-gray-100 dark:hover:bg-muted"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            onClick={handleSubmit}
            disabled={saving}
            aria-busy={saving}
            className="flex-1 bg-blue-600 hover:bg-blue-700 transition-all duration-200 shadow-sm"
          >
            {saving ? "Updating..." : isEdit ? "Update Package" : "Create Package"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
