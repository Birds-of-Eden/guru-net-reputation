"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { Target, Loader2 } from "lucide-react";

interface CreateTasksButtonProps {
  clientId: string;
  disabled?: boolean;
  onTaskCreationComplete?: () => void;
}

export default function CreateTasksButton({ 
  clientId, 
  disabled = false,
  onTaskCreationComplete,
}: CreateTasksButtonProps) {
  const [isCreating, setIsCreating] = useState(false);
  const createTasks = async () => {
    setIsCreating(true);
    try {
      const response = await fetch("/api/tasks/create-dataentry-posting-tasks/auto", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ clientId }),
      });

      const data = await response.json();

      if (!response.ok) throw new Error(data.message || "Failed to create tasks");
      if (data.assigned) toast.success(data.message);
      else toast.info(data.message);
      onTaskCreationComplete?.();
    } catch (error: any) {
      console.error("Error creating tasks:", error);
      toast.error(error.message || "Failed to create tasks");
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <Button
      onClick={createTasks}
      disabled={isCreating || disabled}
      className={` bg-linear-to-r from-emerald-600 to-green-600 hover:from-emerald-700 hover:to-green-700 text-white h-11 flex-1 rounded-xl font-semibold transition-all duration-300 ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
      title={disabled ? 'Tasks already created' : 'Create posting tasks for this client'}
    >
      {isCreating ? (
        <>
          <Loader2 className="h-4 w-4 mr-2 animate-spin" />
          Creating Tasks...
        </>
      ) : (
        <>
          <Target className="h-4 w-4 mr-2" />
          Create Tasks
        </>
      )}
    </Button>
  );
}
