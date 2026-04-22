/**
 * Historical preview reads only durable committed versions — either the
 * current durable head or an explicitly selected restore snapshot.
 * Live Box workspace preview, when available elsewhere, must not mutate or
 * replace this durable history selector.
 */
export function resolveDurableProjectVersion(input: {
  currentVersion: number;
  requestedVersion?: number | null;
}): number {
  return input.requestedVersion ?? input.currentVersion;
}
