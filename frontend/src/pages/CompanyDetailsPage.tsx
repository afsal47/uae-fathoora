import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Pencil, RefreshCw } from 'lucide-react';
import {
  adminOpsApi,
  type CompanyDetails,
} from '../lib/api';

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

export default function CompanyDetailsPage() {
  const { tenantId } = useParams<{ tenantId: string }>();
  const [company, setCompany] = useState<CompanyDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const load = async (mode: 'initial' | 'refresh' = 'initial') => {
    if (!tenantId) {
      setError('Missing tenant id.');
      setLoading(false);
      return;
    }
    if (mode === 'refresh') setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const data = await adminOpsApi.getCompany(tenantId);
      setCompany(data);
    } catch (err) {
      setCompany(null);
      setError(apiErrorMessage(err));
    } finally {
      if (mode === 'refresh') setRefreshing(false);
      else setLoading(false);
    }
  };

  useEffect(() => {
    void load('initial');
  }, [tenantId]);

  if (loading) return <div className="loading-state">Loading…</div>;

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <Link to="/tenants" className="btn-link mb-2 inline-flex items-center gap-1">
            <ArrowLeft size={14} /> Back to tenants
          </Link>
          <h1 className="page-title">
            {company ? company.name : 'Company details'}
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {company && (
            <Link to="/tenants" className="btn btn-secondary">
              <Pencil size={14} /> Edit on Tenants
            </Link>
          )}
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
      </header>

      {error && <p className="alert-error">{error}</p>}

      {!error && !company && (
        <div className="panel">
          <div className="panel-empty">Company not found.</div>
        </div>
      )}

      {company && (
        <>
          <div className="stat-grid">
            <div className="stat-card">
              <div>
                <p className="stat-label">Status</p>
                <p className="stat-value text-base">
                  <span className={`badge ${company.isActive ? 'badge-success' : 'badge-danger'}`}>
                    {company.isActive ? 'Active' : 'Inactive'}
                  </span>
                </p>
              </div>
            </div>
            <div className="stat-card">
              <div>
                <p className="stat-label">Invoices</p>
                <p className="stat-value">{company.invoiceCount}</p>
              </div>
            </div>
            <div className="stat-card">
              <div>
                <p className="stat-label">Legal entities</p>
                <p className="stat-value">{company.legalEntities.length}</p>
              </div>
            </div>
            <div className="stat-card">
              <div>
                <p className="stat-label">Integrations</p>
                <p className="stat-value">{company.integrations.length}</p>
              </div>
            </div>
            <div className="stat-card">
              <div>
                <p className="stat-label">ASP connections</p>
                <p className="stat-value">{company.aspConnections.length}</p>
              </div>
            </div>
          </div>

          <div className="panel">
            <div className="panel-header">
              <h2 className="panel-title">Invoice status counts</h2>
            </div>
            {company.invoicesByStatus.length === 0 ? (
              <div className="panel-empty">No invoices for this company.</div>
            ) : (
              <div className="data-table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Status</th>
                      <th className="!text-right">Count</th>
                    </tr>
                  </thead>
                  <tbody>
                    {company.invoicesByStatus.map((row) => (
                      <tr key={row.status}>
                        <td>
                          <span className="badge badge-neutral">{row.status}</span>
                        </td>
                        <td className="cell-right tabular-nums">{row.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="panel">
            <div className="panel-header">
              <h2 className="panel-title">Legal entities</h2>
            </div>
            {company.legalEntities.length === 0 ? (
              <div className="panel-empty">No legal entities.</div>
            ) : (
              <div className="data-table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Name</th>
                      <th>TRN</th>
                      <th>Email</th>
                      <th className="cell-status">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {company.legalEntities.map((le) => (
                      <tr key={le.id}>
                        <td className="cell-mono">{le.code}</td>
                        <td className="cell-wrap">{le.name}</td>
                        <td className="font-mono text-xs">{le.trn ?? '—'}</td>
                        <td className="cell-wrap">{le.email ?? '—'}</td>
                        <td className="cell-status">
                          <span className={`badge ${le.isActive ? 'badge-success' : 'badge-danger'}`}>
                            {le.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="panel">
            <div className="panel-header">
              <h2 className="panel-title">Integrations</h2>
            </div>
            {company.integrations.length === 0 ? (
              <div className="panel-empty">No integrations.</div>
            ) : (
              <div className="data-table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Name</th>
                      <th>Auth</th>
                      <th>API key</th>
                      <th>API secret</th>
                      <th>Legal entity</th>
                      <th className="cell-status">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {company.integrations.map((integ) => (
                      <tr key={integ.id}>
                        <td className="cell-mono">{integ.code}</td>
                        <td className="cell-wrap">{integ.name}</td>
                        <td>{integ.authType}</td>
                        <td className="font-mono text-xs">{integ.apiKey}</td>
                        <td className="font-mono text-xs">{integ.apiSecret}</td>
                        <td className="cell-mono">
                          {integ.legalEntity?.code ?? '—'}
                        </td>
                        <td className="cell-status">
                          <span className={`badge ${integ.isActive ? 'badge-success' : 'badge-danger'}`}>
                            {integ.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="panel">
            <div className="panel-header">
              <h2 className="panel-title">ASP connections</h2>
            </div>
            {company.aspConnections.length === 0 ? (
              <div className="panel-empty">No ASP connections.</div>
            ) : (
              <div className="data-table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Provider</th>
                      <th>Legal entity</th>
                      <th>Environment</th>
                      <th>Credential keys</th>
                      <th>Last test</th>
                      <th className="cell-status">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {company.aspConnections.map((conn) => (
                      <tr key={conn.id}>
                        <td className="cell-mono">
                          {conn.aspProvider?.code ?? conn.aspProviderId}
                        </td>
                        <td className="cell-mono">
                          {conn.legalEntity?.code ?? conn.legalEntityId}
                        </td>
                        <td>{conn.environment}</td>
                        <td className="font-mono text-xs">
                          {conn.credentialKeys.length > 0
                            ? conn.credentialKeys.join(', ')
                            : '—'}
                        </td>
                        <td className="text-xs">
                          {conn.lastTestStatus ?? '—'}
                          {conn.lastTestAt
                            ? ` · ${new Date(conn.lastTestAt).toLocaleString()}`
                            : ''}
                        </td>
                        <td className="cell-status">
                          <span className="badge badge-neutral">{conn.status}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
