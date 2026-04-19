/**
 * Safe-preview rule:
 * project preview reads only durable committed versions — either the current
 * committed project version or an explicitly selected restore snapshot.
 * It must never read sandbox / Box workspace head directly.
 */
export function resolveDurableProjectVersion(input: {
  currentVersion: number;
  requestedVersion?: number | null;
}): number {
  return input.requestedVersion ?? input.currentVersion;
}
