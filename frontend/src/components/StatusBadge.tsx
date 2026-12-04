const colors: Record<string, string> = {
  DRAFT: 'badge-neutral',
  QUEUED: 'badge-warning',
  SUBMITTING: 'badge-info',
  SUBMITTED: 'badge-accent',
  ACCEPTED: 'badge-success',
  COMPLETED: 'badge-success',
  REJECTED: 'badge-danger',
  FAILED: 'badge-danger',
  SUBMISSION_UNKNOWN: 'badge-warning',
  CANCELLED: 'badge-neutral',
  PENDING: 'badge-warning',
  RECEIVED: 'badge-info',
  UNKNOWN: 'badge-warning',
  NOT_APPLICABLE: 'badge-neutral',
  HUB_INGEST_ACCEPTED: 'badge-info',
  ACTIVE: 'badge-success',
  INACTIVE: 'badge-danger',
  OK: 'badge-success',
  PASS: 'badge-success',
  PASSED: 'badge-success',
  ERROR: 'badge-danger',
};

export default function StatusBadge({ status }: { status: string }) {
  const cls = colors[status] ?? 'badge-neutral';
  const label = status
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
  return <span className={`badge ${cls}`}>{label}</span>;
}
