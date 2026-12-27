import type {
  PreviewEntity,
  QualityFinding,
  QualityReport,
  ReviewItem,
  ReviewItemStatus,
  ReviewTargetKind,
} from '../../api/types';

export const STATUS_LABELS: Record<ReviewItemStatus, string> = {
  open: 'To check',
  confirmed: 'Confirmed',
  changes_proposed: 'Changes proposed',
};

/** Chip colours for a review item's status. */
export const ITEM_STATUS_CHIP: Record<ReviewItemStatus, string> = {
  open: 'warn',
  confirmed: 'ok',
  changes_proposed: 'neutral',
};

export const KIND_LABELS: Record<ReviewTargetKind, string> = {
  organisation: 'Organisation',
  service: 'Service',
  channel: 'Channel',
};

export const ENVIRONMENT_LABELS = { production: 'Production', test: 'Test' } as const;

export interface ReviewItemDetails extends ReviewItem {
  current: PreviewEntity | null;
  quality: QualityReport | null;
}

/** "1 error, 2 warnings", or "checks passed" when there are no findings. */
export function checkSummary(findings: QualityFinding[]): string {
  const errors = findings.filter((f) => f.severity === 'error').length;
  const warnings = findings.length - errors;
  const parts = [
    errors > 0 && `${errors} ${errors === 1 ? 'error' : 'errors'}`,
    warnings > 0 && `${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : 'checks passed';
}

/** A PTV date (YYYY-MM-DD) as Finnish day.month.year, without a timezone shift. */
export function finnishDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-');
  return `${Number(day)}.${Number(month)}.${year}`;
}
