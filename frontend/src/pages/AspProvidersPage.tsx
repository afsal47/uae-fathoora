import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Search } from 'lucide-react';
import {
  aspProviderApi,
  type AspProvider,
} from '../lib/api';

export default function AspProvidersPage() {
  const [providers, setProviders] = useState<AspProvider[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const load = (mode: 'silent' | 'refresh' = 'silent') => {
    if (mode === 'refresh') setRefreshing(true);
    aspProviderApi
      .list()
      .then((providerRows) => {
        setProviders(providerRows);
      })
      .catch(() => {
        setProviders([]);
      })
      .finally(() => {
        setLoading(false);
        if (mode === 'refresh') setRefreshing(false);
      });
  };

  useEffect(() => {
    void load();
  }, []);

  const applySearch = (event?: React.FormEvent) => {
    event?.preventDefault();
    setSearchQuery(searchInput.trim());
  };

  const filteredProviders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return providers;
    return providers.filter((p) => {
      const haystack = [
        p.code,
        p.name,
        p.status,
        p.integrationImplementationStatus,
        p.adapterRegistered ? 'IMPLEMENTED' : 'NOT_IMPLEMENTED',
        p.integrationReady ? 'Ready' : 'Not ready',
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [providers, searchQuery]);

  if (loading) return <div className="loading-state">Loading…</div>;

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1 className="page-title">ASP Adapters</h1>
        </div>
      </header>

      <section className="page-filters" aria-label="ASP adapter filters">
        <form className="filter-bar" onSubmit={applySearch}>
          <div className="field filter-bar-search">
            <label htmlFor="asp-adapter-search" className="field-label">
              Search
            </label>
            <input
              id="asp-adapter-search"
              className="input"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Code, name, status…"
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
              onClick={() => load('refresh')}
            >
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : undefined} />
              Refresh
            </button>
          </div>
        </form>
      </section>

      <div className="panel">
        {providers.length === 0 ? (
          <div className="panel-empty">
            No adapters found. Register EVATRA / HUB_INGEST (or a new Nest
            adapter) in the backend, then refresh.
          </div>
        ) : filteredProviders.length === 0 ? (
          <div className="panel-empty">No adapters match your search.</div>
        ) : (
          <div className="data-table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Adapter</th>
                  <th>Name</th>
                  <th>Mode</th>
                  <th>Status</th>
                  <th>Implementation</th>
                  <th>Readiness</th>
                </tr>
              </thead>
              <tbody>
                {filteredProviders.map((p) => (
                  <tr key={p.id}>
                    <td className="cell-mono">{p.code}</td>
                    <td className="cell-wrap">{p.name}</td>
                    <td className="cell-mono">{p.adapterMode ?? 'CUSTOM'}</td>
                    <td>{p.status}</td>
                    <td>
                      {p.integrationImplementationStatus ??
                        (p.adapterRegistered ? 'IMPLEMENTED' : 'NOT_IMPLEMENTED')}
                    </td>
                    <td>{p.integrationReady ? 'Ready' : 'Not ready'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
