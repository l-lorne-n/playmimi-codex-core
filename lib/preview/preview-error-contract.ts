export type PreviewErrorContract = {
  status: number;
  error: {
    code: string;
    message: string;
    sessionId: string;
    requestedVersion: number | null;
  };
};

export function getPreviewErrorDetails(code: string): { message: string; status: number } {
  switch (code) {
    case 'preview_invalid_historical_version':
      return {
        message: 'The requested preview version is unavailable.',
        status: 400,
      };
    case 'preview_manifest_invalid':
      return {
        message: 'Preview configuration is invalid.',
        status: 422,
      };
    case 'preview_entrypoint_missing':
      return {
        message: 'No preview entrypoint was found for this project.',
        status: 422,
      };
    case 'preview_dependency_install_failed':
      return {
        message: 'Preview dependencies could not be installed.',
        status: 422,
      };
    case 'preview_healthcheck_failed':
      return {
        message: 'Preview started but did not become reachable.',
        status: 422,
      };
    case 'preview_supervisor_start_failed':
    default:
      return {
        message: 'Preview failed to start.',
        status: 422,
      };
  }
}

export function buildPreviewErrorContract(
  code: string,
  sessionId: string,
  requestedVersion: number | null,
): PreviewErrorContract {
  const { message, status } = getPreviewErrorDetails(code);

  return {
    status,
    error: {
      code,
      message,
      sessionId,
      requestedVersion,
    },
  };
}

export function buildUnknownPreviewStartupErrorContract(
  sessionId: string,
  requestedVersion: number | null,
): PreviewErrorContract {
  return buildPreviewErrorContract('preview_supervisor_start_failed', sessionId, requestedVersion);
}
