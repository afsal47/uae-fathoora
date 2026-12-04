import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CircleHelp, Pencil, Plus, RefreshCw, Search } from 'lucide-react';
import ConfirmModal from '../components/ConfirmModal';
import Modal from '../components/Modal';
import SelectMenu from '../components/SelectMenu';
import StatusToggle from '../components/StatusToggle';
import { useConfirmAction } from '../hooks/useConfirmAction';
import {
  aspConnectionApi,
  aspProviderApi,
  legalEntityApi,
  tenantApi,
  type AspApiConfig,
  type AspConnection,
  type AspProvider,
  type LegalEntity,
  type Tenant,
} from '../lib/api';

const CONNECTION_FIELD_TOOLTIPS = {
  legalEntity:
    'Select the legal entity for which this ASP connection will be configured.',
  aspProvider:
    'Select an ACTIVE custom ASP adapter (EVATRA, HUB_INGEST, …) set up under ASP Adapters.',
  environment:
    'Select the ASP environment for this connection. Use SANDBOX for testing and PRODUCTION for live invoice processing.',
  status:
    'Select the connection status. ACTIVE enables this connection for invoice processing, while INACTIVE disables it.',
  apiKey:
    'Enter the API key provided by the selected ASP for authenticating this legal entity. Credentials are securely stored and must not be shared.',
  portalEmail:
    'Enter the ASP portal account email associated with the API key. This email is used during ASP authentication.',
  accessToken:
    'Enter the bearer access token issued by the ASP. Leave blank when editing to keep the existing token.',
  username:
    'Enter the Basic Auth username issued by the ASP for this legal entity.',
  password:
    'Enter the Basic Auth password issued by the ASP. Leave blank when editing to keep the existing password.',
  clientId:
    'Enter the OAuth2 client ID issued by the ASP for client-credentials authentication.',
  clientSecret:
    'Enter the OAuth2 client secret. Leave blank when editing to keep the existing secret.',
  customCredential:
    'Credential value required by this ASP auth configuration. Stored encrypted; never returned by the API.',
} as const;

type CredentialFieldDef = {
  name: string;
  label: string;
  tooltip: string;
  inputType: 'password' | 'email' | 'text';
};

function FieldLabel({
  label,
  tooltip,
}: {
  label: string;
  tooltip: string;
}) {
  return (
    <span className="field-label-row">
      <span>{label}</span>
      <span className="field-tooltip">
        <button
          type="button"
          className="field-tooltip-trigger"
          aria-label={`Help: ${label}`}
          tabIndex={0}
        >
          <CircleHelp size={14} aria-hidden="true" />
        </button>
        <span role="tooltip" className="field-tooltip-bubble">
          {tooltip}
        </span>
      </span>
    </span>
  );
}

function Field({
  label,
  tooltip,
  children,
  wide,
}: {
  label: string;
  tooltip: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="field" style={wide ? { gridColumn: '1 / -1' } : undefined}>
      <FieldLabel label={label} tooltip={tooltip} />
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

function parseAuthConfigJson(raw?: string | null): Record<string, unknown> {
  if (!raw?.trim()) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    /* ignore invalid JSON */
  }
  return {};
}

function resolveApiConfig(
  provider: AspProvider | undefined,
  environment: string,
): AspApiConfig | undefined {
  if (!provider?.apiConfigs?.length) return undefined;
  const env = environment.toUpperCase();
  return (
    provider.apiConfigs.find((c) => c.environment.toUpperCase() === env) ??
    provider.apiConfigs[0]
  );
}

/**
 * Credential fields shown on Connections, driven by provider auth type / adapter.
 * Secrets are entered here; ASP Adapters configures endpoints / status for custom Nest adapters.
 */
function credentialFieldsForConnection(params: {
  provider?: AspProvider;
  environment: string;
}): { authType: string; fields: CredentialFieldDef[]; hint: string } {
  const provider = params.provider;
  const code = (provider?.code ?? '').toUpperCase();
  const adapterMode = (provider?.adapterMode ?? 'CUSTOM').toUpperCase();
  const apiConfig = resolveApiConfig(provider, params.environment);
  const authConfig = parseAuthConfigJson(apiConfig?.authConfigJson);
  const authType = String(apiConfig?.authType ?? 'NONE').toUpperCase();

  if (code === 'HUB_INGEST') {
    return {
      authType: 'NONE',
      fields: [],
      hint: 'HUB_INGEST is hub-only (source → hub). No outbound ASP credentials.',
    };
  }

  // EVATRA (and legacy GENERIC) use portal R-Auth: apiKey + email.
  if (code === 'EVATRA' || code === 'GENERIC' || adapterMode === 'CUSTOM') {
    if (adapterMode === 'CUSTOM') {
      return {
        authType: 'CUSTOM',
        fields: [
          {
            name: 'apiKey',
            label: 'API key',
            tooltip: CONNECTION_FIELD_TOOLTIPS.apiKey,
            inputType: 'password',
          },
          {
            name: 'email',
            label: 'Portal email',
            tooltip: CONNECTION_FIELD_TOOLTIPS.portalEmail,
            inputType: 'email',
          },
        ],
        hint: 'Custom adapter credentials (e.g. EVATRA R-Auth).',
      };
    }
  }

  const field = (
    name: string,
    label: string,
    tooltip: string,
    inputType: CredentialFieldDef['inputType'] = 'password',
  ): CredentialFieldDef => ({ name, label, tooltip, inputType });

  switch (authType) {
    case 'API_KEY': {
      const keyName = String(authConfig.apiKeyCredentialKey ?? 'apiKey').trim() || 'apiKey';
      return {
        authType,
        fields: [
          field(
            keyName,
            keyName === 'apiKey' ? 'API key' : `API key (${keyName})`,
            CONNECTION_FIELD_TOOLTIPS.apiKey,
          ),
        ],
        hint: `API key authentication — stored as credentials.${keyName}.`,
      };
    }
    case 'LOGIN_JWT': {
      const keyName =
        String(authConfig.apiKeyCredentialKey ?? 'apiKey').trim() || 'apiKey';
      const emailKey =
        String(authConfig.loginEmailCredentialKey ?? 'email').trim() || 'email';
      return {
        authType,
        fields: [
          field(
            keyName,
            keyName === 'apiKey' ? 'API key' : `API key (${keyName})`,
            CONNECTION_FIELD_TOOLTIPS.apiKey,
          ),
          field(
            emailKey,
            emailKey === 'email' ? 'Portal email' : `Email (${emailKey})`,
            CONNECTION_FIELD_TOOLTIPS.portalEmail,
            'email',
          ),
        ],
        hint: 'LOGIN_JWT — hub posts apiKey+email to login, then sends JWT on later calls.',
      };
    }
    case 'BEARER': {
      const keyName =
        String(authConfig.tokenCredentialKey ?? 'accessToken').trim() || 'accessToken';
      return {
        authType,
        fields: [
          field(
            keyName,
            keyName === 'accessToken' ? 'Access token' : `Access token (${keyName})`,
            CONNECTION_FIELD_TOOLTIPS.accessToken,
          ),
        ],
        hint: 'Bearer token authentication.',
      };
    }
    case 'BASIC': {
      const userKey =
        String(authConfig.usernameCredentialKey ?? 'username').trim() || 'username';
      const passKey =
        String(authConfig.passwordCredentialKey ?? 'password').trim() || 'password';
      return {
        authType,
        fields: [
          field(
            userKey,
            userKey === 'username' ? 'Username' : `Username (${userKey})`,
            CONNECTION_FIELD_TOOLTIPS.username,
            'text',
          ),
          field(
            passKey,
            passKey === 'password' ? 'Password' : `Password (${passKey})`,
            CONNECTION_FIELD_TOOLTIPS.password,
          ),
        ],
        hint: 'Basic authentication — username and password.',
      };
    }
    case 'OAUTH2_CLIENT_CREDENTIALS': {
      const idKey =
        String(authConfig.clientIdCredentialKey ?? 'clientId').trim() || 'clientId';
      const secretKey =
        String(authConfig.clientSecretCredentialKey ?? 'clientSecret').trim() ||
        'clientSecret';
      return {
        authType,
        fields: [
          field(
            idKey,
            idKey === 'clientId' ? 'Client ID' : `Client ID (${idKey})`,
            CONNECTION_FIELD_TOOLTIPS.clientId,
            'text',
          ),
          field(
            secretKey,
            secretKey === 'clientSecret' ? 'Client secret' : `Client secret (${secretKey})`,
            CONNECTION_FIELD_TOOLTIPS.clientSecret,
          ),
        ],
        hint: 'OAuth2 client-credentials — client ID and secret.',
      };
    }
    case 'CUSTOM_HEADERS': {
      const credentialHeaders =
        authConfig.credentialHeaders &&
        typeof authConfig.credentialHeaders === 'object' &&
        !Array.isArray(authConfig.credentialHeaders)
          ? (authConfig.credentialHeaders as Record<string, string>)
          : {};
      const keys = [...new Set(Object.values(credentialHeaders).map((v) => String(v).trim()).filter(Boolean))];
      if (keys.length === 0) {
        return {
          authType,
          fields: [
            field('apiKey', 'API key', CONNECTION_FIELD_TOOLTIPS.apiKey),
          ],
          hint: 'Custom header auth — enter credential values referenced by the provider auth settings.',
        };
      }
      return {
        authType,
        fields: keys.map((key) =>
          field(key, key, CONNECTION_FIELD_TOOLTIPS.customCredential),
        ),
        hint: 'Custom header auth — credentials mapped into request headers.',
      };
    }
    case 'NONE':
      return {
        authType,
        fields: [],
        hint: 'No credentials required for this provider auth type.',
      };
    default:
      return {
        authType,
        fields: [
          field('apiKey', 'API key', CONNECTION_FIELD_TOOLTIPS.apiKey),
          field('email', 'Portal email', CONNECTION_FIELD_TOOLTIPS.portalEmail, 'email'),
        ],
        hint: 'Enter credentials required by this ASP.',
      };
  }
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
  authType,
  hint,
  existingKeys,
}: {
  fields: CredentialFieldDef[];
  authType: string;
  hint: string;
  existingKeys?: string[];
}) {
  if (fields.length === 0) {
    return (
      <p className="text-xs" style={{ gridColumn: '1 / -1', opacity: 0.8 }}>
        {hint}
      </p>
    );
  }

  return (
    <>
      <p className="text-xs" style={{ gridColumn: '1 / -1', opacity: 0.8 }}>
        Auth type: <strong>{authType}</strong>. {hint} Secrets are encrypted; leave blank when
        editing to keep existing values.
      </p>
      {fields.map((field) => (
        <Field key={field.name} label={field.label} tooltip={field.tooltip}>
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
  const [editEnvironment, setEditEnvironment] = useState<'SANDBOX' | 'PRODUCTION'>(
    'SANDBOX',
  );
  const { ask, confirmProps } = useConfirmAction();

  const showToast = (type: 'success' | 'error', message: string) => {
    setToast({ type, message });
    window.setTimeout(() => setToast(null), 3500);
  };

  useEffect(() => {
    Promise.all([tenantApi.list(), aspProviderApi.list()])
      .then(([t, p]) => {
        setTenants(t);
        setProviders(p);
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
        environment: createEnvironment,
      }),
    [createProvider, createEnvironment],
  );

  const editProvider =
    providers.find((p) => p.id === editing?.aspProviderId) ?? editing?.aspProvider;
  const editCreds = useMemo(
    () =>
      credentialFieldsForConnection({
        provider: editProvider,
        environment: editEnvironment,
      }),
    [editProvider, editEnvironment],
  );

  const handleCreate = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');
    const fd = new FormData(e.currentTarget);
    const credentials = collectCredentialsFromForm(fd, createCreds.fields);

    const data: Record<string, unknown> = {
      legalEntityId: String(fd.get('legalEntityId')),
      aspProviderId: String(fd.get('aspProviderId')),
      environment: String(fd.get('environment')),
      status: String(fd.get('status') ?? 'INACTIVE'),
      credentials,
    };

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
      environment: String(fd.get('environment')),
      status: String(fd.get('status') ?? editing.status),
      credentials,
    };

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

  const handleActivate = (connection: AspConnection, nextStatus: 'ACTIVE' | 'INACTIVE') => {
    const activating = nextStatus === 'ACTIVE';
    const label = `${connection.legalEntity?.code ?? 'Legal entity'} · ${connection.environment}`;
    ask(
      {
        title: activating ? 'Activate connection?' : 'Deactivate connection?',
        description: activating
          ? `Activate ${label}? This becomes the active ${connection.environment} ASP for invoice processing.`
          : `Deactivate ${label}? Invoice submissions will stop using this connection until you activate it again.`,
        confirmLabel: activating ? 'Activate' : 'Deactivate',
        tone: activating ? 'primary' : 'danger',
      },
      async () => {
        setError('');
        try {
          await aspConnectionApi.update(selectedTenant, connection.id, {
            status: nextStatus,
          });
          // Update UI immediately so Activate ↔ Deactivate swaps without waiting on reload.
          setConnections((prev) =>
            prev.map((row) => {
              if (row.id === connection.id) {
                return { ...row, status: nextStatus };
              }
              if (
                activating &&
                row.legalEntityId === connection.legalEntityId &&
                row.environment === connection.environment &&
                row.status === 'ACTIVE'
              ) {
                return { ...row, status: 'INACTIVE' };
              }
              return row;
            }),
          );
          showToast(
            'success',
            activating ? 'Connection activated' : 'Connection deactivated',
          );
          await reloadConnections(selectedTenant);
        } catch (err: unknown) {
          const message = readErrorMessage(err, 'Failed to update connection');
          setError(message);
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
                  <th className="cell-actions" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {filteredConnections.map((c) => (
                  <tr key={c.id}>
                    <td className="cell-strong">{c.legalEntity?.code ?? c.legalEntityId}</td>
                    <td>{c.aspProvider?.code ?? c.aspProviderId}</td>
                    <td>{c.environment}</td>
                    <td>{c.status}</td>
                    <td>{(c.credentialKeys ?? []).join(', ') || '—'}</td>
                    <td>{c.lastTestStatus ?? '—'}</td>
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
                            setEditing(c);
                          }}
                        >
                          <Pencil size={14} /> Edit
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => void handleTest(c)}
                        >
                          Test
                        </button>
                        {c.status === 'ACTIVE' ? (
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm btn-action-status"
                            onClick={() => handleActivate(c, 'INACTIVE')}
                          >
                            Deactivate
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm btn-action-status"
                            onClick={() => handleActivate(c, 'ACTIVE')}
                          >
                            Activate
                          </button>
                        )}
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
          <Field label="Legal entity" tooltip={CONNECTION_FIELD_TOOLTIPS.legalEntity}>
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
          <Field label="ASP adapter" tooltip={CONNECTION_FIELD_TOOLTIPS.aspProvider}>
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
          <Field label="Environment" tooltip={CONNECTION_FIELD_TOOLTIPS.environment}>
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
          <Field label="Status" tooltip={CONNECTION_FIELD_TOOLTIPS.status}>
            <StatusToggle />
          </Field>
          <ConnectionCredentialFields
            fields={createCreds.fields}
            authType={createCreds.authType}
            hint={createCreds.hint}
          />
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
            <Field label="Legal entity" tooltip={CONNECTION_FIELD_TOOLTIPS.legalEntity}>
              <input
                className="input is-locked"
                disabled
                value={`${editing.legalEntity?.code ?? editing.legalEntityId}${
                  editing.legalEntity?.name ? ` — ${editing.legalEntity.name}` : ''
                }`}
              />
            </Field>
            <Field label="ASP provider" tooltip={CONNECTION_FIELD_TOOLTIPS.aspProvider}>
              <input
                className="input is-locked"
                disabled
                value={`${editing.aspProvider?.code ?? editing.aspProviderId}${
                  editing.aspProvider?.name ? ` — ${editing.aspProvider.name}` : ''
                }`}
              />
            </Field>
            <Field label="Environment" tooltip={CONNECTION_FIELD_TOOLTIPS.environment}>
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
            <Field label="Status" tooltip={CONNECTION_FIELD_TOOLTIPS.status}>
              <StatusToggle defaultActive={editing.status === 'ACTIVE'} />
            </Field>
            <ConnectionCredentialFields
              fields={editCreds.fields}
              authType={editCreds.authType}
              hint={editCreds.hint}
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
