import { useEffect, useState } from 'react';
import { Eye, RefreshCw, Search } from 'lucide-react';
import Modal from '../components/Modal';
import SelectMenu from '../components/SelectMenu';
import StatusBadge from '../components/StatusBadge';
import {
  adminOpsApi,
  tenantApi,
  type AspSubmissionDetail,
  type AspSubmissionListItem,
  type Tenant,
} from '../lib/api';

const PAGE_SIZE = 25;

function apiErrorMessage(error: unknown) {
  if (error && typeof error === 'object' && 'response' in error) {
    const response = (error as { response?: { data?: { message?: string | string[] } } }).response;
    const message = response?.data?.message;
    if (Array.isArray(message)) return message.join(', ');
    if (typeof message === 'string' && message.trim()) return message;
  }
  if (error instanceof Error && error.message) return error.message;
  return 'Request failed.';
}

function prettyMaybeJson(raw?: string | null) {
  if (!raw) return '—';
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export default function AspSubmissionsPage() {
  const [items, setItems] = useState<AspSubmissionListItem[]>([]);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [tenantFilter, setTenantFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [detail, setDetail] = useState<AspSubmissionDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');

  const load = async (mode: 'initial' | 'refresh' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const [result, tenantRows] = await Promise.all([
        adminOpsApi.listSubmissions({
          tenantId: tenantFilter || undefined,
          status: statusFilter || undefined,
          search: searchQuery || undefined,
          page,
          pageSize: PAGE_SIZE,
        }),
        tenantApi.list(),
      ]);
      setItems(result.items);
      setTotal(result.total);
      setTenants(tenantRows);
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      if (mode === 'refresh') setRefreshing(false);
      else setLoading(false);
    }
  };

  useEffect(() => {
    void load('initial');
  }, [page, tenantFilter, statusFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const rangeStart = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(page * PAGE_SIZE, total);

  const openDetail = async (id: string) => {
    setDetail(null);
    setDetailError('');
    setDetailLoading(true);
    try {
      setDetail(await adminOpsApi.getSubmission(id));
    } catch (err) {
      setDetailError(apiErrorMessage(err));
    } finally {
      setDetailLoading(false);
    }
  };

  if (loading) return <div className="loading-state">Loading…</div>;

  return (
    <div className="page page-fill">
      <header className="page-header">
        <div>
          <h1 className="page-title">ASP submissions</h1>
        </div>
      </header>

      <section className="page-filters" aria-label="Submission filters">
        <form
          className="filter-bar"
          onSubmit={(e) => {
            e.preventDefault();
            setPage(1);
            setSearchQuery(searchInput.trim());
          }}
        >
          <div className="field filter-bar-tenant">
            <label htmlFor="submission-tenant-filter" className="field-label">
              Tenant
            </label>
            <SelectMenu
              id="submission-tenant-filter"
              value={tenantFilter}
              onChange={(v) => {
                setPage(1);
                setTenantFilter(v);
              }}
              placeholder="All tenants"
              labelOnly
              options={[
                { value: '', label: 'All tenants' },
                ...tenants.map((t) => ({
                  value: t.id,
                  label: t.code,
                  description: t.name,
                })),
              ]}
            />
          </div>
          <div className="field filter-bar-tenant">
            <label htmlFor="submission-status-filter" className="field-label">
              Status
            </label>
            <SelectMenu
              id="submission-status-filter"
              value={statusFilter}
              onChange={(v) => {
                setPage(1);
                setStatusFilter(v);
              }}
              placeholder="All statuses"
              labelOnly
              options={[
                { value: '', label: 'All statuses' },
                { value: 'SUCCESS', label: 'SUCCESS' },
                { value: 'FAILED', label: 'FAILED' },
                { value: 'PENDING', label: 'PENDING' },
                { value: 'REJECTED', label: 'REJECTED' },
              ]}
            />
          </div>
          <div className="field filter-bar-search">
            <label htmlFor="submission-search" className="field-label">
              Search
            </label>
            <input
              id="submission-search"
              className="input"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Invoice #, seller, buyer…"
            />
          </div>
          <div className="filter-bar-actions">
            <button type="submit" className="btn btn-search">
              <Search size={14} /> Search
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={refreshing}
              onClick={() => void load('refresh')}
            >
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : undefined} />
              Refresh
            </button>
          </div>
        </form>
      </section>

      <div className="panel panel-fill">
        {error && <p className="alert-error mx-5 mt-4">{error}</p>}

        {items.length === 0 && !error ? (
          <div className="panel-empty">No ASP submissions found.</div>
        ) : items.length === 0 ? (
          <div className="panel-empty">No results for the current filters.</div>
        ) : (
          <>
            <div className="data-table-viewport">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Tenant</th>
                    <th>Invoice #</th>
                    <th>Attempt</th>
                    <th>Document</th>
                    <th className="cell-status">Status</th>
                    <th>Created</th>
                    <th className="cell-actions">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((row) => (
                    <tr key={row.id}>
                      <td className="cell-mono">
                        {row.invoice?.tenant?.code ?? '—'}
                      </td>
                      <td className="cell-strong">
                        {row.invoice?.invoiceNumber ?? row.invoiceId}
                      </td>
                      <td className="tabular-nums">{row.attemptNo}</td>
                      <td className="cell-mono text-xs">
                        {row.invoice?.documentType ?? '—'}
                      </td>
                      <td className="cell-status">
                        <StatusBadge status={row.status} />
                      </td>
                      <td className="text-xs">
                        {new Date(row.createdAt).toLocaleString()}
                      </td>
                      <td className="cell-actions">
                        <button
                          type="button"
                          className="btn-link"
                          onClick={() => void openDetail(row.id)}
                        >
                          <Eye size={14} /> View
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="panel-footer">
              <p>
                Showing {rangeStart}–{rangeEnd} of {total}
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </button>
                <span className="tabular-nums text-xs text-[var(--color-ink-subtle)]">
                  Page {page} of {totalPages}
                </span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      <Modal
        open={detail !== null || detailLoading || Boolean(detailError)}
        title={
          detail
            ? `Submission — ${detail.invoice?.invoiceNumber ?? detail.invoiceId}`
            : 'Submission detail'
        }
        onClose={() => {
          setDetail(null);
          setDetailError('');
        }}
        size="xl"
      >
        {detailLoading && <p className="text-sm text-[var(--color-ink-subtle)]">Loading…</p>}
        {detailError && <p className="alert-error">{detailError}</p>}
        {detail && (
          <div className="space-y-4">
            {detail.errorMessage && (
              <pre className="border border-red-200 bg-red-50 px-4 py-3 whitespace-pre-wrap break-words font-sans text-sm text-red-700">
                {detail.errorMessage}
              </pre>
            )}
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--color-ink-subtle)]">
                  PINT release
                </p>
                <p className="mt-1 text-sm">{detail.pintAeRelease ?? '—'}</p>
              </div>
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--color-ink-subtle)]">
                  Profile
                </p>
                <p className="mt-1 font-mono text-xs">{detail.profileId ?? '—'}</p>
              </div>
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wide text-[var(--color-ink-subtle)]">
                  Customization
                </p>
                <p className="mt-1 font-mono text-xs">{detail.customizationId ?? '—'}</p>
              </div>
            </div>
            <div>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--color-ink-subtle)]">
                XML
              </p>
              <pre className="max-h-72 overflow-auto whitespace-pre border border-slate-800 bg-slate-950 p-4 font-mono text-xs text-slate-100">
                {detail.xml?.trim() ? detail.xml : '—'}
              </pre>
            </div>
            <div>
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--color-ink-subtle)]">
                ASP response
              </p>
              <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words border border-[var(--color-line-soft)] bg-slate-50 p-3 font-mono text-xs">
                {prettyMaybeJson(detail.aspResponse)}
              </pre>
            </div>
            {detail.payloadJson && (
              <div>
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--color-ink-subtle)]">
                  Payload
                </p>
                <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words border border-[var(--color-line-soft)] bg-slate-50 p-3 font-mono text-xs">
                  {prettyMaybeJson(detail.payloadJson)}
                </pre>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
