//app/admin/clients/onboarding/page.tsx

"use client";

import { useState, useCallback } from "react";
import { GeneralInfo } from "@/components/onboarding/general-info";
import { WebsiteInfo } from "@/components/onboarding/website-info";
import { DataEntryReviewInfo } from "@/components/onboarding/DataEntryReviewInfo";
import { OtherInfo } from "@/components/onboarding/other-info";
import { StepIndicator } from "@/components/onboarding/step-indicator";
import { BiographyInfo } from "@/components/onboarding/biography-info";
import { ImageGallery } from "@/components/onboarding/image-gallery";
import { PackageInfo } from "@/components/onboarding/package-info";
import { TemplateSelection } from "@/components/onboarding/template-selection";
import type { OnboardingFormData } from "@/types/onboarding";
import { useOnboardingAutosave } from "@/hooks/use-onboarding-autosave";
import { AutosaveIndicator } from "@/components/onboarding/autosave-indicator";
import { OnboardingFormSkeleton } from "@/components/onboarding/onboarding-form-skeleton";

const steps = [
  { id: 1, title: "General Info", component: GeneralInfo },
  { id: 2, title: "Website Info", component: WebsiteInfo },
  { id: 3, title: "Biography", component: BiographyInfo },
  { id: 4, title: "Image Gallery", component: ImageGallery },
  { id: 5, title: "Other Info", component: OtherInfo },
  { id: 6, title: "Package", component: PackageInfo },
  { id: 7, title: "Template", component: TemplateSelection },
  { id: 8, title: "Review", component: DataEntryReviewInfo },
];

export default function OnboardingPage() {
  const [currentStep, setCurrentStep] = useState(1);
  const [nameError, setNameError] = useState("");
  const [formData, setFormData] = useState<OnboardingFormData>({
    name: "",
    progress: 0,
    socialLinks: [],
    selectedArticles: [],
  });
  const [draftRestored, setDraftRestored] = useState(false);

  const updateFormData = (data: Partial<OnboardingFormData>) => {
    if (data.name !== undefined) setNameError("");
    setFormData((prev) => ({ ...prev, ...data }));
  };

  // Callback for draft restoration
  const handleRestoreDraft = useCallback((restoredData: OnboardingFormData) => {
    setFormData(restoredData);
    setDraftRestored(true);
  }, []);

  // Auto-save hook
  const { saveStatus, hasDraft, clearDraft, lastSavedAt } =
    useOnboardingAutosave(formData, currentStep, {
      storageKey: "onboarding-draft-data-entry",
      debounceMs: 2000,
      onRestore: handleRestoreDraft,
    });

  const nextStep = () => {
    if (currentStep < steps.length) {
      setCurrentStep(currentStep + 1);
    }
  };

  const previousStep = () => {
    if (currentStep > 1) {
      setCurrentStep(currentStep - 1);
    }
  };

  const goToStep = (stepId: number) => {
    setCurrentStep(stepId);
  };

  const CurrentStepComponent = steps.find(
    (step) => step.id === currentStep
  )?.component;

  if (!CurrentStepComponent) {
    return <OnboardingFormSkeleton />;
  }

  return (
    <>
      <AutosaveIndicator
        status={saveStatus}
        hasDraft={hasDraft}
        lastSavedAt={lastSavedAt}
        onClearDraft={clearDraft}
      />

      <div className="min-h-screen bg-linear-to-br from-purple-50 via-pink-50 to-orange-50 py-12 dark:from-purple-950/40 dark:via-pink-950/40 dark:to-orange-950/40">
        <div>
          <StepIndicator
            steps={steps}
            currentStep={currentStep}
            onStepClick={goToStep}
          />
          <div className="bg-white/80 backdrop-blur-sm rounded-2xl shadow-xl border border-white/20 p-8 md:p-12 dark:bg-card/80 dark:border-border/20">
            <CurrentStepComponent
              formData={formData}
              updateFormData={updateFormData}
              nameError={nameError}
              onReturnToReview={() => setCurrentStep(steps.length)}
              onNameError={(message: string) => {
                setNameError(message);
                setCurrentStep(1);
              }}
              onNext={nextStep}
              onPrevious={previousStep}
              clearDraft={clearDraft}
            />
          </div>
        </div>
      </div>
    </>
  );
}
