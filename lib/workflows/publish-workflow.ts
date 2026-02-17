/**
 * Publish Workflow
 * 使用 Workflow DevKit 实现发布流程（包括封面生成和内容审核）
 */
import { getWritable } from "workflow";
import { generateCoverImage } from "@/lib/agent/image";
import { moderateGameContent } from "@/lib/agent/moderation";
import * as blob from "@/lib/storage";

// ============================================
// Step Functions (带自动重试能力)
// ============================================

/**
 * 生成封面图片并流式输出进度 - 带自动重试
 */
async function generateCoverStep(
  projectId: string,
  projectTitle: string,
  currentVersion?: number
): Promise<{ coverUrl: string }> {
  "use step";

  // 获取可写流用于进度更新（必须在 step 函数中调用）
  const writable = getWritable<string>();
  const writer = writable.getWriter();

  try {
    console.log(`[generateCoverStep] Generating cover for: ${projectTitle}`);
    await writer.write(`data: ${JSON.stringify({ step: "cover", status: "generating" })}\n\n`);

    // 生成封面图片（使用项目文件进行智能提示词生成）
    const imageResult = await generateCoverImage(projectTitle, projectId, currentVersion);

    // 上传到 blob 存储
    const coverUrl = await blob.writeBinaryFile(
      projectId,
      0, // 封面使用 version 0
      "cover.png",
      imageResult.base64,
      imageResult.mimeType
    );

    console.log(`[generateCoverStep] Cover saved: ${coverUrl}`);
    await writer.write(`data: ${JSON.stringify({ step: "cover", status: "done", coverUrl })}\n\n`);

    return { coverUrl };
  } finally {
    // 无论成功失败都释放 writer（后续步骤还需要写入）
    writer.releaseLock();
  }
}

/**
 * 内容审核步骤 - 使用 AI 检查游戏标题和封面
 */
async function moderateContentStep(
  projectId: string,
  projectTitle: string,
  coverUrl?: string
): Promise<{
  success: boolean;
  shouldFlag: boolean;
  manualExaminationRequired: boolean;
  reason: string | null;
}> {
  "use step";

  const writable = getWritable<string>();
  const writer = writable.getWriter();

  try {
    console.log(`[moderateContentStep] Moderating content for: ${projectTitle}`);
    await writer.write(`data: ${JSON.stringify({ step: "moderation", status: "checking" })}\n\n`);

    const result = await moderateGameContent(projectTitle, coverUrl);

    console.log(`[moderateContentStep] Moderation complete: shouldFlag=${result.shouldFlag}, manual=${result.manualExaminationRequired}`);
    await writer.write(`data: ${JSON.stringify({ step: "moderation", status: "done", ...result })}\n\n`);

    // 释放 writer 但不关闭流（后续步骤还需要写入）
    writer.releaseLock();
    return {
      success: true,
      ...result,
    };
  } catch (error) {
    console.error(`[moderateContentStep] Error:`, error);
    await writer.write(`data: ${JSON.stringify({ step: "moderation", status: "failed", error: error instanceof Error ? error.message : "审核失败" })}\n\n`);
    writer.releaseLock();
    // On error, mark for manual examination
    return {
      success: false,
      shouldFlag: false,
      manualExaminationRequired: true,
      reason: "Automated moderation failed",
    };
  }
}

/**
 * 更新项目发布状态并流式输出进度 - 带自动重试
 */
async function updatePublishStatusStep(
  projectId: string,
  isPublished: boolean,
  coverUrl?: string,
  currentVersion?: number,
  moderation?: {
    shouldFlag: boolean;
    manualExaminationRequired: boolean;
    reason: string | null;
  },
  isPublicListed?: boolean
): Promise<{
  success: boolean;
  isPublished: boolean;
  isPublicListed: boolean;
  publishedAt?: string;
  viewCount: number;
  playCount: number;
  coverUrl?: string;
  publishedVersion?: number;
}> {
  "use step";

  // 获取可写流用于进度更新
  const writable = getWritable<string>();
  const writer = writable.getWriter();

  try {
    await writer.write(`data: ${JSON.stringify({ step: "publish", status: "updating" })}\n\n`);

    const { db, projects } = await import("@/lib/db");
    const { eq } = await import("drizzle-orm");

    const updateData: Record<string, unknown> = {
      isPublished,
      updatedAt: new Date(),
    };

    if (isPublicListed !== undefined) {
      updateData.isPublicListed = isPublicListed;
    }

    if (isPublished) {
      updateData.publishedAt = new Date();
      // 锁定发布版本
      if (currentVersion !== undefined) {
        updateData.publishedVersion = currentVersion;
      }
    }

    if (coverUrl) {
      updateData.coverUrl = coverUrl;
    }

    // Save moderation results
    if (moderation) {
      updateData.shouldFlag = moderation.shouldFlag;
      updateData.manualExaminationRequired = moderation.manualExaminationRequired;
      updateData.moderationReason = moderation.reason;
      updateData.moderatedAt = new Date();
    }

    await db.update(projects).set(updateData).where(eq(projects.id, projectId));

    // 获取更新后的项目数据
    const project = await db.query.projects.findFirst({
      where: eq(projects.id, projectId),
    });

    console.log(`[updatePublishStatusStep] Project ${projectId} published: ${isPublished}`);

    const result = {
      success: true,
      isPublished: project?.isPublished ?? false,
      isPublicListed: project?.isPublicListed ?? true,
      publishedAt: project?.publishedAt?.toISOString(),
      viewCount: project?.viewCount ?? 0,
      playCount: project?.playCount ?? 0,
      coverUrl: project?.coverUrl ?? undefined,
      publishedVersion: project?.publishedVersion ?? undefined,
    };

    await writer.write(`data: ${JSON.stringify({ step: "publish", status: "done", ...result })}\n\n`);
    await writer.write(`data: ${JSON.stringify({ step: "complete" })}\n\n`);
    await writer.write(`data: [DONE]\n\n`);

    return result;
  } catch (error) {
    console.error("[updatePublishStatusStep] Error:", error);
    await writer.write(`data: ${JSON.stringify({ step: "error", error: String(error) })}\n\n`);
    await writer.write(`data: [DONE]\n\n`);
    throw error;
  } finally {
    await writer.close();
  }
}

// ============================================
// Main Workflow
// ============================================

export interface PublishWorkflowInput {
  projectId: string;
  projectTitle: string;
  publish: boolean;
  isPublicListed?: boolean;
  currentCoverUrl?: string | null;
  currentVersion?: number;
}

export interface PublishWorkflowResult {
  success: boolean;
  isPublished: boolean;
  isPublicListed: boolean;
  publishedAt?: string;
  viewCount: number;
  playCount: number;
  coverUrl?: string;
  publishedVersion?: number;
  error?: string;
}

/**
 * 发布 Workflow
 * 可恢复、可重试的发布流程
 * 注意：getWritable() 必须在 step 函数中调用，不能在 workflow 函数中直接调用
 */
export async function publishWorkflow(
  input: PublishWorkflowInput
): Promise<PublishWorkflowResult> {
  "use workflow";

  const { projectId, projectTitle, publish, isPublicListed, currentCoverUrl, currentVersion } = input;

  try {
    let coverUrl = currentCoverUrl ?? undefined;

    // 如果是发布操作且没有封面，先生成封面
    // "use step" 会自动重试失败的步骤
    if (publish && !currentCoverUrl) {
      try {
        const coverResult = await generateCoverStep(projectId, projectTitle, currentVersion);
        coverUrl = coverResult.coverUrl;
      } catch (error) {
        console.error(`[publishWorkflow] Cover generation failed after retries:`, error);
        if (isPublicListed) {
          // 发布到社区必须有封面
          return {
            success: false,
            isPublished: false,
            isPublicListed: true,
            viewCount: 0,
            playCount: 0,
            error: error instanceof Error ? error.message : '封面生成失败，无法发布到社区',
          };
        }
        // 仅链接分享时封面生成失败不阻止发布
      }
    }

    // 内容审核（仅在发布时）
    let moderation: {
      shouldFlag: boolean;
      manualExaminationRequired: boolean;
      reason: string | null;
    } | undefined;

    if (publish) {
      const moderationResult = await moderateContentStep(projectId, projectTitle, coverUrl);
      moderation = {
        shouldFlag: moderationResult.shouldFlag,
        manualExaminationRequired: moderationResult.manualExaminationRequired,
        reason: moderationResult.reason,
      };
    }

    // 更新发布状态
    const result = await updatePublishStatusStep(projectId, publish, coverUrl, currentVersion, moderation, isPublicListed);

    return result;
  } catch (error) {
    console.error("[publishWorkflow] Error:", error);
    return {
      success: false,
      isPublished: false,
      isPublicListed: true,
      viewCount: 0,
      playCount: 0,
      error: error instanceof Error ? error.message : "发布失败",
    };
  }
}
