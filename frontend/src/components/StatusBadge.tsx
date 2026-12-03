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
