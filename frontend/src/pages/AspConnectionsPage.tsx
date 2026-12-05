import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pencil, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import ConfirmModal from '../components/ConfirmModal';
import Modal from '../components/Modal';
import SelectMenu from '../components/SelectMenu';
import StatusBadge from '../components/StatusBadge';
import StatusToggle from '../components/StatusToggle';
import { useConfirmAction } from '../hooks/useConfirmAction';
import {
  aspConnectionApi,
  aspProviderApi,
  legalEntityApi,
  tenantApi,
  type AspAdapterCatalogItem,
  type AspConnection,
  type AspProvider,
  type LegalEntity,
  type Tenant,
} from '../lib/api';

type CredentialFieldDef = {
  name: string;
  label: string;
  inputType: 'password' | 'email' | 'text';
};

function Field({
  label,
  children,
  wide,
}: {
  label: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="field" style={wide ? { gridColumn: '1 / -1' } : undefined}>
      <label className="field-label">{label}</label>
      {children}
    </div>
  );
}

function readErrorMessage(err: unknown, fallback: string): string {
  const message = (err as { response?: { data?: { message?: string | string[] } } })
    ?.response?.data?.message;
  if (Array.isArray(message)) return message.join(', ');
  if (typeof message === 'string' && message.trim()) return message;
  return fallback;
}

/**
 * Credential fields come from the Nest adapter catalog (GET /asp-providers/adapters).
 * Host / paths / validation stay in adapter code — connections only collect tenant secrets.
 */
function credentialFieldsForConnection(params: {
  provider?: AspProvider;
  adapters: AspAdapterCatalogItem[];
}): { authType: string; fields: CredentialFieldDef[]; hint: string } {
  const code = (params.provider?.code ?? '').toUpperCase();
  const catalogCode = code === 'GENERIC' ? 'EVATRA' : code;
  const adapter = params.adapters.find((a) => a.code.toUpperCase() === catalogCode);

  if (!adapter) {
    return {
      authType: 'NONE',
      fields: [],
      hint:
        'Unknown adapter. Add a Nest ASP adapter in code (like EvatraAdapter), then connect the tenant here.',
    };
  }

  const fields: CredentialFieldDef[] = adapter.connectionCredentialFields.map((f) => ({
    name: f.name,
    label: f.label,
    inputType: f.inputType,
  }));

  return {
    authType: adapter.authType,
    fields,
    hint: adapter.connectionHint,
  };
}

function collectCredentialsFromForm(
  fd: FormData,
  fields: CredentialFieldDef[],
): Record<string, string> | undefined {
  const credentials: Record<string, string> = {};
  for (const field of fields) {
    const value = String(fd.get(field.name) ?? '').trim();
    if (value) credentials[field.name] = value;
  }
  return Object.keys(credentials).length ? credentials : undefined;
}

function ConnectionCredentialFields({
  fields,
  existingKeys,
}: {
  fields: CredentialFieldDef[];
  existingKeys?: string[];
}) {
  if (fields.length === 0) return null;

  return (
    <>
      {fields.map((field) => (
        <Field key={field.name} label={field.label}>
          <input
            className="input"
            name={field.name}
            type={field.inputType}
            autoComplete={field.inputType === 'password' ? 'new-password' : 'off'}
            placeholder={
              existingKeys?.includes(field.name)
                ? 'Leave blank to keep existing'
                : undefined
            }
          />
        </Field>
      ))}
    </>
  );
}

export default function AspConnectionsPage() {
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [providers, setProviders] = useState<AspProvider[]>([]);
  const [adapters, setAdapters] = useState<AspAdapterCatalogItem[]>([]);
  const [legalEntities, setLegalEntities] = useState<LegalEntity[]>([]);
  const [connections, setConnections] = useState<AspConnection[]>([]);
  const [selectedTenant, setSelectedTenant] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<AspConnection | null>(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [createProviderId, setCreateProviderId] = useState('');
  const [createLegalEntityId, setCreateLegalEntityId] = useState('');
  const [createEnvironment, setCreateEnvironment] = useState<'SANDBOX' | 'PRODUCTION'>(
    'SANDBOX',
  );
  const [createStatus, setCreateStatus] = useState<'ACTIVE' | 'INACTIVE'>('INACTIVE');
  const [editEnvironment, setEditEnvironment] = useState<'SANDBOX' | 'PRODUCTION'>(
    'SANDBOX',
  );
  const [editStatus, setEditStatus] = useState<'ACTIVE' | 'INACTIVE'>('INACTIVE');
  const { ask, confirmProps } = useConfirmAction();

  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    window.setTimeout(() => setToast(null), 3500);
  };

  useEffect(() => {
    Promise.all([
      tenantApi.list(),
      aspProviderApi.list(),
      aspProviderApi.listAdapters(),
    ])
      .then(([t, p, a]) => {
        setTenants(t);
        setProviders(p);
        setAdapters(a);
        if (t.length > 0) setSelectedTenant(t[0].id);
        const selectable = p.filter((row) => {
          const mode = (row.adapterMode ?? 'CUSTOM').toUpperCase();
          if (mode !== 'CUSTOM' || row.status !== 'ACTIVE' || !row.adapterRegistered) {
            return false;
          }
          const impl = row.integrationImplementationStatus;
          return !impl || impl === 'IMPLEMENTED' || impl === 'SCAFFOLD';
        });
        if (selectable.length > 0) setCreateProviderId(selectable[0].id);
      })
      .finally(() => setLoading(false));
  }, []);

  const reloadConnections = async (
    tenantId: string,
    mode: 'silent' | 'refresh' = 'silent',
  ) => {
    if (mode === 'refresh') setRefreshing(true);
    try {
      const [entities, conns] = await Promise.all([
        legalEntityApi.list(tenantId),
        aspConnectionApi.list(tenantId),
      ]);
      setLegalEntities(entities);
      setConnections(conns);
    } finally {
      if (mode === 'refresh') setRefreshing(false);
    }
  };

  useEffect(() => {
    if (!selectedTenant) return;
    void reloadConnections(selectedTenant).catch(() => {
      setLegalEntities([]);
      setConnections([]);
    });
  }, [selectedTenant]);

  const applySearch = (event?: React.FormEvent) => {
    event?.preventDefault();
    setSearchQuery(searchInput.trim());
  };

  const filteredConnections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return connections;
    return connections.filter((c) => {
      const haystack = [
        c.legalEntity?.code,
        c.legalEntityId,
        c.aspProvider?.code,
        c.aspProviderId,
        c.environment,
        c.status,
        c.lastTestStatus,
        ...(c.credentialKeys ?? []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [connections, searchQuery]);

  /** Active Nest-registered custom adapters only (for create dropdown). */
  const selectableProviders = useMemo(
    () =>
      providers.filter((row) => {
        const mode = (row.adapterMode ?? 'CUSTOM').toUpperCase();
        if (mode !== 'CUSTOM') return false;
        if (row.status !== 'ACTIVE') return false;
        if (!row.adapterRegistered) return false;
        const impl = row.integrationImplementationStatus;
        return (
          !impl ||
          impl === 'IMPLEMENTED' ||
          impl === 'SCAFFOLD'
        );
      }),
    [providers],
  );

  const createProvider = selectableProviders.find((p) => p.id === createProviderId);
  const createCreds = useMemo(
    () =>
      credentialFieldsForConnection({
        provider: createProvider,
        adapters,
      }),
    [createProvider, adapters],
  );

  const editProvider =
    providers.find((p) => p.id === editing?.aspProviderId) ?? editing?.aspProvider;
  const editCreds = useMemo(
    () =>
      credentialFieldsForConnection({
        provider: editProvider,
        adapters,
      }),
    [editProvider, adapters],
  );

  const handleCreate = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');
    const fd = new FormData(e.currentTarget);
    const credentials = collectCredentialsFromForm(fd, createCreds.fields);

    const data: Record<string, unknown> = {
      legalEntityId: String(fd.get('legalEntityId')),
      aspProviderId: String(fd.get('aspProviderId')),
      environment: createEnvironment,
      // Controlled status — do not rely on hidden FormData (breaks for adapters with no credential fields).
      status: createStatus,
    };
    if (credentials) data.credentials = credentials;

    setShowForm(false);
    window.setTimeout(() => {
      ask(
        {
          title: 'Create ASP connection?',
          description: 'Are you sure you want to create this connection?',
          confirmLabel: 'Create connection',
        },
        async () => {
          try {
            await aspConnectionApi.create(selectedTenant, data);
            await reloadConnections(selectedTenant);
            showToast('success', 'Connection created');
          } catch (err: unknown) {
            const message = readErrorMessage(err, 'Failed to create connection');
            setError(message);
            showToast('error', message);
            setShowForm(true);
          }
        },
      );
    }, 0);
  };

  const handleUpdate = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editing) return;
    setError('');
    const fd = new FormData(e.currentTarget);
    const credentials = collectCredentialsFromForm(fd, editCreds.fields);
    const connectionId = editing.id;

    const data: Record<string, unknown> = {
      environment: editEnvironment,
      // Controlled status — FormData missed ACTIVE/INACTIVE for HUB_INGEST (no credential inputs).
      status: editStatus,
    };
    if (credentials) data.credentials = credentials;

    setEditing(null);
    window.setTimeout(() => {
      ask(
        {
          title: 'Save connection changes?',
          description: 'Are you sure you want to save these changes?',
          confirmLabel: 'Save changes',
        },
        async () => {
          try {
            await aspConnectionApi.update(selectedTenant, connectionId, data);
            await reloadConnections(selectedTenant);
            showToast('success', 'Connection updated');
          } catch (err: unknown) {
            const message = readErrorMessage(err, 'Failed to update connection');
            setError(message);
            showToast('error', message);
          }
        },
      );
    }, 0);
  };

  const handleDelete = (connection: AspConnection) => {
    setError('');
    setShowForm(false);
    setEditing(null);
    ask(
      {
        title: 'Delete ASP connection?',
        description: `Delete ${connection.aspProvider?.code ?? 'ASP'} (${connection.environment}) for ${connection.legalEntity?.code ?? 'this legal entity'}? This cannot be undone.`,
        confirmLabel: 'Delete connection',
        tone: 'danger',
      },
      async () => {
        try {
          await aspConnectionApi.delete(selectedTenant, connection.id);
          await reloadConnections(selectedTenant);
          showToast('success', 'Connection deleted');
        } catch (err: unknown) {
          const message = readErrorMessage(err, 'Failed to delete connection');
          showToast('error', message);
        }
      },
    );
  };

  const usedEnvironmentsForCreate = useMemo(() => {
    if (!createLegalEntityId) return new Set<string>();
    return new Set(
      connections
        .filter((c) => c.legalEntityId === createLegalEntityId)
        .map((c) => c.environment.toUpperCase()),
    );
  }, [connections, createLegalEntityId]);

  const availableCreateEnvironments = useMemo(() => {
    const all: Array<'SANDBOX' | 'PRODUCTION'> = ['SANDBOX', 'PRODUCTION'];
    return all.filter((env) => !usedEnvironmentsForCreate.has(env));
  }, [usedEnvironmentsForCreate]);

  const availableEditEnvironments = useMemo(() => {
    if (!editing) return ['SANDBOX', 'PRODUCTION'] as Array<'SANDBOX' | 'PRODUCTION'>;
    const usedByOthers = new Set(
      connections
        .filter(
          (c) =>
            c.legalEntityId === editing.legalEntityId && c.id !== editing.id,
        )
        .map((c) => c.environment.toUpperCase()),
    );
    const all: Array<'SANDBOX' | 'PRODUCTION'> = ['SANDBOX', 'PRODUCTION'];
    return all.filter(
      (env) => !usedByOthers.has(env) || env === editing.environment.toUpperCase(),
    );
  }, [connections, editing]);

  const handleTest = async (connection: AspConnection) => {
    try {
      const result = await aspConnectionApi.test(selectedTenant, connection.id);
      if (result.ok) {
        showToast('success', 'Connection test OK');
      } else {
        showToast('error', result.message || 'Connection test failed');
      }
      await reloadConnections(selectedTenant);
    } catch (err: unknown) {
      showToast('error', readErrorMessage(err, 'Connection test failed'));
    }
  };

  if (loading) return <div className="loading-state">Loading…</div>;

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1 className="page-title">ASP Connections</h1>
        </div>
        <div className="page-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={!selectedTenant || legalEntities.length === 0}
            onClick={() => {
              setError('');
              setEditing(null);
              const firstEntityId = legalEntities[0]?.id ?? '';
              setCreateLegalEntityId(firstEntityId);
              setCreateProviderId(
                selectableProviders[0]?.id ?? providers[0]?.id ?? '',
              );
              const used = new Set(
                connections
                  .filter((c) => c.legalEntityId === firstEntityId)
                  .map((c) => c.environment.toUpperCase()),
              );
              setCreateEnvironment(used.has('SANDBOX') ? 'PRODUCTION' : 'SANDBOX');
              setCreateStatus('INACTIVE');
              setShowForm(true);
            }}
          >
            <Plus size={16} /> Add connection
          </button>
        </div>
      </header>

      {toast ? (
        <div
          className={`toast ${toast.type === 'success' ? 'toast-success' : 'toast-error'}`}
          role="status"
        >
          {toast.message}
        </div>
      ) : null}

      <section className="page-filters" aria-label="ASP connection filters">
        <form className="filter-bar" onSubmit={applySearch}>
          <div className="field filter-bar-tenant">
            <label htmlFor="asp-connection-tenant" className="field-label">
              Tenant
            </label>
            <SelectMenu
              id="asp-connection-tenant"
              value={selectedTenant}
              onChange={(value) => {
                setSelectedTenant(value);
                setSearchInput('');
                setSearchQuery('');
              }}
              labelOnly
              options={tenants.map((t) => ({
                value: t.id,
                label: t.code,
                description: t.name,
              }))}
              placeholder="Select tenant"
            />
          </div>
          <div className="field filter-bar-search">
            <label htmlFor="asp-connection-search" className="field-label">
              Search
            </label>
            <input
              id="asp-connection-search"
              className="input"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Entity, provider, env…"
            />
          </div>
          <div className="filter-bar-actions">
            <button type="submit" className="btn btn-search">
              <Search size={14} /> Search
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={refreshing || !selectedTenant}
              onClick={() => selectedTenant && void reloadConnections(selectedTenant, 'refresh')}
            >
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : undefined} />
              Refresh
            </button>
          </div>
        </form>
      </section>

      {error && !showForm && !editing ? <p className="form-error">{error}</p> : null}

      <div className="panel">
        {connections.length === 0 ? (
          <div className="panel-empty">No ASP connections for this tenant yet.</div>
        ) : filteredConnections.length === 0 ? (
          <div className="panel-empty">No connections match your search.</div>
        ) : (
          <div className="data-table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Legal entity</th>
                  <th>Provider</th>
                  <th>Env</th>
                  <th>Status</th>
                  <th>Credentials</th>
                  <th>Last test</th>
                  <th className="cell-actions">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredConnections.map((c) => (
                  <tr key={c.id}>
                    <td className="cell-strong">{c.legalEntity?.code ?? c.legalEntityId}</td>
                    <td>{c.aspProvider?.code ?? c.aspProviderId}</td>
                    <td>{c.environment}</td>
                    <td>
                      <StatusBadge status={c.status} />
                    </td>
                    <td>{(c.credentialKeys ?? []).join(', ') || '—'}</td>
                    <td>
                      {c.lastTestStatus ? (
                        <StatusBadge status={c.lastTestStatus} />
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="cell-actions">
                      <div className="table-actions">
                        <button
                          type="button"
                          className="btn-link"
                          title="Edit connection"
                          onClick={() => {
                            setError('');
                            setShowForm(false);
                            setEditEnvironment(
                              c.environment === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX',
                            );
                            setEditStatus(c.status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE');
                            setEditing(c);
                          }}
                        >
                          <Pencil size={14} /> Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          disabled={c.status !== 'ACTIVE'}
                          title={
                            c.status === 'ACTIVE'
                              ? 'Test connection'
                              : 'Activate the connection in Edit before testing'
                          }
                          onClick={() => void handleTest(c)}
                        >
                          Test
                        </button>
                        <button
                          type="button"
                          className="btn-link is-danger"
                          title="Delete connection"
                          onClick={() => handleDelete(c)}
                        >
                          <Trash2 size={14} /> Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        open={showForm}
        title="Create ASP connection"
        onClose={() => {
          setShowForm(false);
          setError('');
        }}
      >
        <form onSubmit={handleCreate} className="form-grid">
          {error ? <p className="form-error">{error}</p> : null}
          <Field label="Legal entity">
            <select
              className="input"
              name="legalEntityId"
              required
              value={createLegalEntityId}
              onChange={(e) => {
                const nextId = e.target.value;
                setCreateLegalEntityId(nextId);
                const used = new Set(
                  connections
                    .filter((c) => c.legalEntityId === nextId)
                    .map((c) => c.environment.toUpperCase()),
                );
                setCreateEnvironment(used.has('SANDBOX') ? 'PRODUCTION' : 'SANDBOX');
              }}
            >
              {legalEntities.map((le) => (
                <option key={le.id} value={le.id}>
                  {le.code} — {le.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="ASP adapter">
            <select
              className="input"
              name="aspProviderId"
              required
              value={createProviderId}
              onChange={(e) => setCreateProviderId(e.target.value)}
              disabled={selectableProviders.length === 0}
            >
              {selectableProviders.length === 0 ? (
                <option value="">
                  No ACTIVE custom adapters — setup on ASP Adapters first
                </option>
              ) : (
                selectableProviders.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.code} — {p.name}
                  </option>
                ))
              )}
            </select>
          </Field>
          <Field label="Environment">
            {availableCreateEnvironments.length === 0 ? (
              <>
                <input type="hidden" name="environment" value={createEnvironment} />
                <p className="form-error">
                  This legal entity already has SANDBOX and PRODUCTION connections.
                  Only one of each is allowed.
                </p>
              </>
            ) : (
              <select
                className="input"
                name="environment"
                value={
                  availableCreateEnvironments.includes(createEnvironment)
                    ? createEnvironment
                    : availableCreateEnvironments[0]
                }
                onChange={(e) =>
                  setCreateEnvironment(
                    e.target.value === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX',
                  )
                }
              >
                {availableCreateEnvironments.map((env) => (
                  <option key={env} value={env}>
                    {env}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Status">
            <StatusToggle
              active={createStatus === 'ACTIVE'}
              onActiveChange={(on) => setCreateStatus(on ? 'ACTIVE' : 'INACTIVE')}
            />
          </Field>
          <ConnectionCredentialFields fields={createCreds.fields} />
          <div className="form-actions">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={
                selectableProviders.length === 0 ||
                availableCreateEnvironments.length === 0
              }
            >
              Create
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={editing !== null}
        title={
          editing
            ? `Edit connection · ${editing.legalEntity?.code ?? 'Legal entity'} · ${editing.aspProvider?.code ?? 'ASP'}`
            : 'Edit ASP connection'
        }
        onClose={() => {
          setEditing(null);
          setError('');
        }}
      >
        {editing ? (
          <form key={editing.id} onSubmit={handleUpdate} className="form-grid">
            {error ? <p className="form-error">{error}</p> : null}
            <Field label="Legal entity">
              <input
                className="input is-locked"
                disabled
                value={`${editing.legalEntity?.code ?? editing.legalEntityId}${
                  editing.legalEntity?.name ? ` — ${editing.legalEntity.name}` : ''
                }`}
              />
            </Field>
            <Field label="ASP provider">
              <input
                className="input is-locked"
                disabled
                value={`${editing.aspProvider?.code ?? editing.aspProviderId}${
                  editing.aspProvider?.name ? ` — ${editing.aspProvider.name}` : ''
                }`}
              />
            </Field>
            <Field label="Environment">
              <select
                className="input"
                name="environment"
                value={
                  availableEditEnvironments.includes(editEnvironment)
                    ? editEnvironment
                    : availableEditEnvironments[0] ?? editEnvironment
                }
                required
                onChange={(e) =>
                  setEditEnvironment(
                    e.target.value === 'PRODUCTION' ? 'PRODUCTION' : 'SANDBOX',
                  )
                }
              >
                {availableEditEnvironments.map((env) => (
                  <option key={env} value={env}>
                    {env}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Status">
              <StatusToggle
                active={editStatus === 'ACTIVE'}
                onActiveChange={(on) => setEditStatus(on ? 'ACTIVE' : 'INACTIVE')}
                activeLabel="Active"
                inactiveLabel="Inactive"
              />
            </Field>
            <ConnectionCredentialFields
              fields={editCreds.fields}
              existingKeys={editing.credentialKeys}
            />
            <div className="form-actions">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setEditing(null);
                  setError('');
                }}
              >
                Cancel
              </button>
              <button type="submit" className="btn btn-primary">
                Save changes
              </button>
            </div>
          </form>
        ) : null}
      </Modal>

      <ConfirmModal {...confirmProps} />
    </div>
  );
}
