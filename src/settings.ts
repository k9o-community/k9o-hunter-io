/**
 * Effective install settings for hunter-io.
 *
 * The platform offers no install-settings reader to an extension yet, so the SPEC DEFAULT applies and no request value is read
 * (settings are never read from the request body; a caller must not decide the install's
 * configuration). Defaults are from the documented feature-flag defaults.
 */
export interface HunterIoSettings {
  /** Enrichment cache TTL in hours; 0 disables the cache. Spec: 168. */
  readonly cacheTtlHours: number;
  /** Percent of Hunter quota consumed before the quota_warning event. Spec: 80. */
  readonly quotaWarningThresholdPct: number;
}

export const HUNTER_IO_SETTINGS: HunterIoSettings = Object.freeze({
  cacheTtlHours: 168,
  quotaWarningThresholdPct: 80,
});
