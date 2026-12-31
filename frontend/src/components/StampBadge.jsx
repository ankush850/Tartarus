import { AlertTriangle, Check, Clock, Minus } from 'lucide-react';
import { STATUS_LABELS } from './resultHelpers';

const STAMP_ICONS = {
  found: Check,
  nothing: Check,
  timeout: Clock,
  error: AlertTriangle,
  skipped: Minus,
};

/**
 * Ink-stamp verdict badge matching design/VyomVyas4765 ("Abyss"):
 * found (vermilion seal), nothing (green), timeout (gold), error (solid crimson), skipped (muted).
 */
export default function StampBadge({ status = 'nothing', label, className = '' }) {
  const safeStatus = Object.hasOwn(STAMP_ICONS, status) ? status : 'nothing';
  const Icon = STAMP_ICONS[safeStatus];
  const text = label || STATUS_LABELS[safeStatus];

  return (
    <span className={`result-stamp result-stamp--${safeStatus} ${className}`.trim()}>
      <Icon className="h-[13px] w-[13px] shrink-0" strokeWidth={2.6} aria-hidden="true" />
      <span>{text}</span>
    </span>
  );
}
