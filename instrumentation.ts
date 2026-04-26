import * as Sentry from "@sentry/nextjs";
import { registerOTel } from "@vercel/otel";
import { BraintrustExporter } from "@braintrust/otel";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
    void import("./lib/ai-sessions/preview-lifecycle")
      .then(({ ensureGlobalPreviewStartupSweep }) => ensureGlobalPreviewStartupSweep())
      .catch((error) => {
        console.warn("[preview-lifecycle] startup.sweep.import_failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      });
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }

  // Initialize OpenTelemetry with Braintrust
  registerOTel({
    serviceName: "mimo",
    traceExporter: new BraintrustExporter({
      parent: `project_name:${process.env.BRAINTRUST_PROJECT_NAME || "mimo"}`,
      filterAISpans: true, // Only send AI-related spans
    }),
  });
}

export const onRequestError = Sentry.captureRequestError;
