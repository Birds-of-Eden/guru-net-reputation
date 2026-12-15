// app/api/tasks/[id]/approve/route.ts

import { type NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { reviewAccess, triggerReviewedAsset } from "@/lib/qc-posting";
import { PostingError } from "@/lib/data-entry-posting";
import { TEMPLATE_ASSET_REMOVED_FIELD } from "@/lib/template-site-assets";

type Rating = "Excellent" | "Good" | "Average" | "Lazy";

const VALID_RATINGS: Rating[] = [
  "Excellent",
  "Good",
  "Average",
  "Lazy",
] as const;

function timerScoreFromRating(r: Rating): number {
  switch (r) {
    case "Excellent":
      return 70; // 70% of 100
    case "Good":
      return 60;
    case "Average":
      return 50;
    case "Lazy":
      return 40;
  }
}

function clampInt(n: unknown, min: number, max: number): number {
  const x = Number.parseInt(String(n ?? ""), 10);
  if (Number.isNaN(x)) return min;
  return Math.max(min, Math.min(max, x));
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const reviewer = await reviewAccess();
    const { id } = await params;
    const body = await request.json();

    const {
      // required
      performanceRating,
      // manual 6 metrics (each 0..5)
      keyword = 0,
      contentQuality = 0,
      image = 0,
      seo = 0,
      grammar = 0,
      humanization = 0,
      // optional meta
      notes,
    }: {
      performanceRating?: Rating;
      keyword?: number;
      contentQuality?: number;
      image?: number;
      seo?: number;
      grammar?: number;
      humanization?: number;
      notes?: string;
    } = body ?? {};

    // ---- Validate rating ----
    if (!performanceRating || !VALID_RATINGS.includes(performanceRating)) {
      return NextResponse.json(
        {
          error:
            "Valid performanceRating is required (Excellent|Good|Average|Lazy).",
        },
        { status: 400 }
      );
    }

    // ---- Sanitize manual inputs (integers 0..5) ----
    const sKeyword = clampInt(keyword, 0, 5);
    const sContentQuality = clampInt(contentQuality, 0, 5);
    const sImage = clampInt(image, 0, 5);
    const sSeo = clampInt(seo, 0, 5);
    const sGrammar = clampInt(grammar, 0, 5);
    const sHumanization = clampInt(humanization, 0, 5);

    // ---- Compute scores ----
    const timerScore = timerScoreFromRating(performanceRating);
    const manualSum =
      sKeyword + sContentQuality + sImage + sSeo + sGrammar + sHumanization; // 0..30
    const total = Math.max(0, Math.min(100, timerScore + manualSum)); // 0..100

    // ---- Ensure task exists & grab assignee for notification ----
    const existing = await prisma.task.findUnique({
      where: { id, AND: reviewer.scope },
      select: {
        id: true,
        name: true,
        assignedToId: true,
        assignmentId: true,
        templateSiteAssetId: true,
        templateSiteAsset: { select: { [TEMPLATE_ASSET_REMOVED_FIELD]: true } },
        assignedTo: { select: { id: true, name: true } },
        category: { select: { id: true, name: true } },
      },
    });
    if (!existing) {
      return NextResponse.json({ error: "Task not found" }, { status: 404 });
    }
    if (existing.templateSiteAsset?.[TEMPLATE_ASSET_REMOVED_FIELD]) {
      return NextResponse.json({ error: "This task's site was removed from the template." }, { status: 409 });
    }

    // ---- Persist QC review into Task ----
    const qcPayload = {
      timerScore, // 40..70
      keyword: sKeyword, // 0..5
      contentQuality: sContentQuality,
      image: sImage,
      seo: sSeo,
      grammar: sGrammar,
      humanization: sHumanization,
      total, // 0..100
      reviewerId: reviewer.id,
      reviewedAt: new Date().toISOString(),
      notes: typeof notes === "string" ? notes : null,
    };

    const updatedTask = await prisma.task.update({
      where: { id, AND: reviewer.scope, assignedToId: existing.assignedToId },
      data: {
        status: "qc_approved",
        performanceRating,
        qcReview: qcPayload, // JSON blob with all QC details
        qcTotalScore: total, // cached total for fast list/sort
        updatedAt: new Date(),
      },
      include: {
        assignedTo: {
          select: {
            id: true,
            name: true,
            firstName: true,
            lastName: true,
            email: true,
            category: true,
          },
        },
        client: { select: { id: true, name: true, company: true } },
        category: { select: { id: true, name: true } },
        assignment: {
          include: {
            template: {
              include: {
                package: { select: { name: true } },
              },
            },
          },
        },
        templateSiteAsset: { select: { name: true, type: true } },
      },
    });

    // ---- Notify assigned agent (optional but useful) ----
    if (existing.assignedToId) {
      await prisma.notification.create({
        data: {
          userId: existing.assignedToId,
          taskId: existing.id,
          type: "performance",
          message: `${updatedTask.assignedTo?.name ?? "Your"} task "${
            existing.name
          }" has been QC approved. Rating: ${performanceRating}. Score: ${total}%.`,
          createdAt: new Date(),
        },
      });
    }

    // ---- Notify admins and managers ----
    const adminsAndManagers = await prisma.user.findMany({
      where: { role: { name: { in: ["admin", "manager"] } } },
      select: { id: true },
    });

    if (adminsAndManagers.length) {
      await prisma.notification.createMany({
        data: adminsAndManagers.map((u) => ({
          userId: u.id,
          taskId: existing.id,
          type: "performance",
          message: `Task "${existing.name}" has been QC approved. Rating: ${performanceRating}. Score: ${total}%.`,
          createdAt: new Date(),
        })),
      });
    }

    // ---- 🚀 Auto-trigger posting task generation for QC tasks ----
    let postingResult: any = null;
    let postingTriggered = false;

    // Check if this is a task that should trigger posting
    // Includes: QC tasks, Asset Creation tasks, etc.
    const categoryName = existing.category?.name?.toLowerCase() || "";
    
    const shouldTriggerPosting = reviewer.independentReview && (
      categoryName.includes("qc") ||
      categoryName.includes("quality") ||
      categoryName.includes("asset creation") ||
      categoryName.includes("social asset") ||
      categoryName.includes("web2") ||
      categoryName.includes("content writing") ||
      categoryName.includes("graphics"));

    if (shouldTriggerPosting && existing.templateSiteAssetId && existing.assignmentId) {
      try {
        postingResult = await triggerReviewedAsset(id);
        postingTriggered = true;
      } catch (error) {
        // Approval is already saved. Report the failed handoff for an authorized retry.
        console.error("Error auto-triggering posting for task", id, error);
      }
    }

    return NextResponse.json({
      ...updatedTask,
      autoTrigger: {
        shouldTriggerPosting,
        postingTriggered,
        postingResult: postingTriggered ? postingResult : null,
      },
    });
  } catch (error) {
    if (error instanceof PostingError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Error approving task:", error);
    return NextResponse.json(
      { error: "Failed to approve task" },
      { status: 500 }
    );
  }
}
