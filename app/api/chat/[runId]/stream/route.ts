import { getRun } from "workflow/api";
import { auth } from "@clerk/nextjs/server";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ runId: string }> }
) {
  const { userId } = await auth();
  if (!userId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { runId } = await params;
  const url = new URL(request.url);
  const startIndex = parseInt(url.searchParams.get("startIndex") || "0", 10);

  try {
    const run = getRun(runId);
    const stream = run.getReadable({ startIndex });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    console.error("[chat/stream] Failed to resume workflow:", error);
    return new Response("Workflow run not found", { status: 404 });
  }
}
