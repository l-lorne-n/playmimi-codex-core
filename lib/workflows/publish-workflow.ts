/**
 * Publish Workflow
 * 使用 Workflow DevKit 实现发布流程（包括封面生成）
 */
import { getWritable } from "workflow";
import { generateCoverImage } from "@/lib/agent/image";
import * as blob from "@/lib/blob";

// ============================================
// Step Functions (带自动重试能力)
// ============================================

/**
 * 生成封面图片 - 带自动重试
 */
async function generateCoverStep(
  projectId: string,
  projectTitle: string
): Promise<{ success: boolean; coverUrl?: string; error?: string }> {
  "use step";

  try {
    console.log(`[generateCoverStep] Generating cover for: ${projectTitle}`);

    // 生成封面图片
    const imageResult = await generateCoverImage(projectTitle);

    // 上传到 blob 存储
    const coverUrl = await blob.writeBinaryFile(
      projectId,
      0, // 封面使用 version 0
      "cover.png",
      imageResult.base64,
      imageResult.mimeType
    );

    console.log(`[generateCoverStep] Cover saved: ${coverUrl}`);
    return { success: true, coverUrl };
  } catch (error) {
    console.error(`[generateCoverStep] Error:`, error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "封面生成失败",
    };
  }
}

/**
 * 更新项目发布状态 - 带自动重试
 */
async function updatePublishStatusStep(
  projectId: string,
  isPublished: boolean,
  coverUrl?: string
): Promise<{
  success: boolean;
  isPublished: boolean;
  publishedAt?: string;
  viewCount: number;
  playCount: number;
  coverUrl?: string;
}> {
  "use step";

  const { db, projects } = await import("@/lib/db");
  const { eq } = await import("drizzle-orm");

  const updateData: Record<string, unknown> = {
    isPublished,
    updatedAt: new Date(),
  };

  if (isPublished) {
    updateData.publishedAt = new Date();
  }

  if (coverUrl) {
    updateData.coverUrl = coverUrl;
  }

  await db.update(projects).set(updateData).where(eq(projects.id, projectId));

  // 获取更新后的项目数据
  const project = await db.query.projects.findFirst({
    where: eq(projects.id, projectId),
  });

  console.log(`[updatePublishStatusStep] Project ${projectId} published: ${isPublished}`);

  return {
    success: true,
    isPublished: project?.isPublished ?? false,
    publishedAt: project?.publishedAt?.toISOString(),
    viewCount: project?.viewCount ?? 0,
    playCount: project?.playCount ?? 0,
    coverUrl: project?.coverUrl ?? undefined,
  };
}

// ============================================
// Main Workflow
// ============================================

export interface PublishWorkflowInput {
  projectId: string;
  projectTitle: string;
  publish: boolean;
  currentCoverUrl?: string | null;
}

export interface PublishWorkflowResult {
  success: boolean;
  isPublished: boolean;
  publishedAt?: string;
  viewCount: number;
  playCount: number;
  coverUrl?: string;
  error?: string;
}

/**
 * 发布 Workflow
 * 可恢复、可重试的发布流程
 */
export async function publishWorkflow(
  input: PublishWorkflowInput
): Promise<PublishWorkflowResult> {
  "use workflow";

  const { projectId, projectTitle, publish, currentCoverUrl } = input;

  // 获取可写流用于进度更新
  const writable = getWritable<string>();
  const writer = writable.getWriter();

  try {
    let coverUrl = currentCoverUrl ?? undefined;

    // 如果是发布操作且没有封面，先生成封面
    if (publish && !currentCoverUrl) {
      await writer.write(`data: ${JSON.stringify({ step: "cover", status: "generating" })}\n\n`);

      const coverResult = await generateCoverStep(projectId, projectTitle);

      if (coverResult.success && coverResult.coverUrl) {
        coverUrl = coverResult.coverUrl;
        await writer.write(`data: ${JSON.stringify({ step: "cover", status: "done", coverUrl })}\n\n`);
      } else {
        await writer.write(`data: ${JSON.stringify({ step: "cover", status: "failed", error: coverResult.error })}\n\n`);
        // 封面生成失败不阻止发布，继续
      }
    }

    // 更新发布状态
    await writer.write(`data: ${JSON.stringify({ step: "publish", status: "updating" })}\n\n`);

    const result = await updatePublishStatusStep(projectId, publish, coverUrl);

    await writer.write(`data: ${JSON.stringify({ step: "publish", status: "done", ...result })}\n\n`);
    await writer.write(`data: ${JSON.stringify({ step: "complete" })}\n\n`);
    await writer.write(`data: [DONE]\n\n`);

    return result;
  } catch (error) {
    console.error("[publishWorkflow] Error:", error);
    await writer.write(`data: ${JSON.stringify({ step: "error", error: String(error) })}\n\n`);
    await writer.write(`data: [DONE]\n\n`);
    return {
      success: false,
      isPublished: false,
      viewCount: 0,
      playCount: 0,
      error: error instanceof Error ? error.message : "发布失败",
    };
  } finally {
    await writer.close();
  }
}
