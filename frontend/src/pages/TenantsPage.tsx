import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Building, Eye, Pencil, Plus, RefreshCw, Search } from 'lucide-react';
import ConfirmModal from '../components/ConfirmModal';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useConfirmAction } from '../hooks/useConfirmAction';
import {
  legalEntityApi,
  tenantApi,
  type LegalEntity,
  type Tenant,
} from '../lib/api';

/** Browsers treat email + password as a login and ignore autocomplete="off". */
function unlockOnFocus(e: React.FocusEvent<HTMLInputElement>) {
  e.currentTarget.readOnly = false;
}

function AutofillTrap() {
  return (
    <div className="absolute w-0 h-0 overflow-hidden" aria-hidden="true">
      <input type="text" tabIndex={-1} autoComplete="username" />
      <input type="password" tabIndex={-1} autoComplete="current-password" />
    </div>
  );
}

const appDialogContentClass =
  'flex max-h-[min(92dvh,880px)] w-full max-w-[calc(100%-1.5rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl';

const appDialogHeaderClass =
  'gap-1 border-b border-border bg-secondary/40 px-4 py-3 pr-12 sm:px-5';

export default function TenantsPage() {
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingTenant, setEditingTenant] = useState<Tenant | null>(null);
  const [legalEntitiesTenant, setLegalEntitiesTenant] = useState<Tenant | null>(null);
  const [legalEntities, setLegalEntities] = useState<LegalEntity[]>([]);
  const [legalEntitiesLoading, setLegalEntitiesLoading] = useState(false);
  const [editingLegalEntity, setEditingLegalEntity] = useState<LegalEntity | null>(null);
  const [showLegalEntityForm, setShowLegalEntityForm] = useState(false);
  const [error, setError] = useState('');
  const [legalEntityError, setLegalEntityError] = useState('');
  const { ask, confirmProps } = useConfirmAction();

  const load = (mode: 'silent' | 'refresh' = 'silent') => {
    if (mode === 'refresh') setRefreshing(true);
    tenantApi
      .list()
      .then(setTenants)
      .catch(() => {})
      .finally(() => {
        setLoading(false);
        if (mode === 'refresh') setRefreshing(false);
      });
  };

  useEffect(() => {
    load();
  }, []);

  const applySearch = (event?: React.FormEvent) => {
    event?.preventDefault();
    setSearchQuery(searchInput.trim());
  };

  const filteredTenants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return tenants;
    return tenants.filter((t) => {
      const haystack = [t.code, t.name, t.trn, t.email]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [tenants, searchQuery]);

  const openCreate = () => {
    setEditingTenant(null);
    setError('');
    setShowForm(true);
  };

  const closeCreate = () => {
    setShowForm(false);
    setError('');
  };

  const openEdit = (tenant: Tenant) => {
    setShowForm(false);
    setError('');
    setEditingTenant(tenant);
  };

  const closeEdit = () => {
    setEditingTenant(null);
    setError('');
  };

  const loadLegalEntities = async (tenantId: string) => {
    setLegalEntitiesLoading(true);
    setLegalEntityError('');
    try {
      const rows = await legalEntityApi.list(tenantId);
      setLegalEntities(rows);
    } catch (err: any) {
      const message = err.response?.data?.message ?? 'Failed to load legal entities';
      setLegalEntityError(Array.isArray(message) ? message.join(', ') : message);
      setLegalEntities([]);
    } finally {
      setLegalEntitiesLoading(false);
    }
  };

  const openLegalEntities = (tenant: Tenant) => {
    setShowForm(false);
    setEditingTenant(null);
    setLegalEntityError('');
    setEditingLegalEntity(null);
    setShowLegalEntityForm(false);
    setLegalEntitiesTenant(tenant);
    void loadLegalEntities(tenant.id);
  };

  const closeLegalEntities = () => {
    setLegalEntitiesTenant(null);
    setLegalEntities([]);
    setEditingLegalEntity(null);
    setShowLegalEntityForm(false);
    setLegalEntityError('');
  };

  const openCreateLegalEntity = () => {
    setEditingLegalEntity(null);
    setLegalEntityError('');
    setShowLegalEntityForm(true);
  };

  const openEditLegalEntity = (entity: LegalEntity) => {
    setEditingLegalEntity(entity);
    setLegalEntityError('');
    setShowLegalEntityForm(true);
  };

  const closeLegalEntityForm = () => {
    setEditingLegalEntity(null);
    setShowLegalEntityForm(false);
    setLegalEntityError('');
  };

  const handleCreate = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');
    const fd = new FormData(e.currentTarget);
    const data: Record<string, string> = {};
    fd.forEach((v, k) => {
      if (typeof v === 'string' && v.trim()) data[k] = v.trim();
    });

    // Close Radix Dialog first — its focus trap blocks ConfirmModal clicks.
    setShowForm(false);
    window.setTimeout(() => {
      ask(
        {
          title: 'Create tenant?',
          description: 'Are you sure you want to create this tenant?',
          confirmLabel: 'Create tenant',
        },
        async () => {
          try {
            await tenantApi.create(data);
            load();
          } catch (err: any) {
            const message = err.response?.data?.message ?? 'Failed to create tenant';
            setError(Array.isArray(message) ? message.join(', ') : message);
            setShowForm(true);
          }
        },
      );
    }, 0);
  };

  const handleUpdate = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editingTenant) return;
    setError('');

    const fd = new FormData(e.currentTarget);
    const data: Record<string, unknown> = {};

    for (const [k, v] of fd.entries()) {
      if (k === 'isActive') continue;
      if (typeof v === 'string' && v.trim()) data[k] = v.trim();
    }
    data.isActive = fd.get('isActive') === 'on';
    const tenantId = editingTenant.id;

    setEditingTenant(null);
    window.setTimeout(() => {
      ask(
        {
          title: 'Save tenant changes?',
          description: 'Are you sure you want to save these changes?',
          confirmLabel: 'Save changes',
        },
        async () => {
          try {
            await tenantApi.update(tenantId, data);
            load();
          } catch (err: any) {
            const message = err.response?.data?.message ?? 'Failed to update tenant';
            setError(Array.isArray(message) ? message.join(', ') : message);
            load();
          }
        },
      );
    }, 0);
  };

  const handleSaveLegalEntity = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!legalEntitiesTenant) return;
    setLegalEntityError('');
    const fd = new FormData(e.currentTarget);
    const name = String(fd.get('name') ?? '').trim();
    const trn = String(fd.get('trn') ?? '').trim() || undefined;
    const email = String(fd.get('email') ?? '').trim() || undefined;
    const isActive = fd.get('isActive') === 'on';

    if (editingLegalEntity) {
      ask(
        {
          title: 'Save legal entity changes?',
          description: `Update ${editingLegalEntity.code} for tenant ${legalEntitiesTenant.code}?`,
          confirmLabel: 'Save changes',
        },
        async () => {
          try {
            await legalEntityApi.update(legalEntitiesTenant.id, editingLegalEntity.id, {
              name,
              trn,
              email,
              isActive,
            });
            closeLegalEntityForm();
            await loadLegalEntities(legalEntitiesTenant.id);
          } catch (err: any) {
            const message = err.response?.data?.message ?? 'Failed to update legal entity';
            setLegalEntityError(Array.isArray(message) ? message.join(', ') : message);
          }
        },
      );
      return;
    }

    const data = {
      code: String(fd.get('code') ?? '').trim(),
      name,
      trn,
      email,
      isActive,
    };

    ask(
      {
        title: 'Create legal entity?',
        description: 'Are you sure you want to create this legal entity?',
        confirmLabel: 'Create legal entity',
      },
      async () => {
        try {
          await legalEntityApi.create(legalEntitiesTenant.id, data);
          closeLegalEntityForm();
          await loadLegalEntities(legalEntitiesTenant.id);
        } catch (err: any) {
          const message = err.response?.data?.message ?? 'Failed to create legal entity';
          setLegalEntityError(Array.isArray(message) ? message.join(', ') : message);
        }
      },
    );
  };

  if (loading) return <div className="loading-state">Loading…</div>;

  return (
    <div className="page">
      <header className="page-header">
        <div>
          <h1 className="page-title">Tenants</h1>
        </div>
        <button type="button" onClick={openCreate} className="btn btn-primary">
          <Plus size={16} />
          New Tenant
        </button>
      </header>

      <Dialog
        open={showForm}
        onOpenChange={(open) => {
          if (!open) closeCreate();
        }}
      >
        <DialogContent showCloseButton className={appDialogContentClass}>
          <DialogHeader className={appDialogHeaderClass}>
            <DialogTitle>Register new tenant</DialogTitle>
            <DialogDescription>Create a tenant and set default invoice submit fields.</DialogDescription>
          </DialogHeader>
          <form
            id="create-tenant-form"
            onSubmit={handleCreate}
            autoComplete="off"
            className="relative flex min-h-0 flex-1 flex-col"
          >
            <AutofillTrap />
            <div className="grid gap-3 px-4 py-3 sm:grid-cols-2 sm:px-5">
              {error && !editingTenant ? (
                <p className="alert-error sm:col-span-2">{error}</p>
              ) : null}
              <div className="grid gap-1.5">
                <Label htmlFor="create-tenant-code">Tenant code *</Label>
                <Input id="create-tenant-code" name="code" required placeholder="TENANT_CODE" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="create-tenant-name">Company name *</Label>
                <Input
                  id="create-tenant-name"
                  name="name"
                  required
                  placeholder="Registered company name"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="create-tenant-trn">TRN</Label>
                <Input id="create-tenant-trn" name="trn" placeholder="Tax registration number" />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="create-tenant-email">Email</Label>
                <Input
                  id="create-tenant-email"
                  name="email"
                  type="text"
                  inputMode="email"
                  autoComplete="off"
                  readOnly
                  onFocus={unlockOnFocus}
                  placeholder="name@company.com"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="create-invoice-type">Invoice type</Label>
                <Input
                  id="create-invoice-type"
                  name="aspInvoiceType"
                  placeholder="e.g. UAE_PINT"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="create-business-type">Business type</Label>
                <Input
                  id="create-business-type"
                  name="aspBusinessType"
                  placeholder="e.g. B2B"
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="create-invoice-source">Invoice source</Label>
                <Input
                  id="create-invoice-source"
                  name="aspInvoiceSource"
                  placeholder="e.g. ERP"
                />
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeCreate}>
                Cancel
              </Button>
              <Button type="submit">Create tenant</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={editingTenant !== null}
        onOpenChange={(open) => {
          if (!open) closeEdit();
        }}
      >
        <DialogContent showCloseButton className={appDialogContentClass}>
          <DialogHeader className={appDialogHeaderClass}>
            <DialogTitle>Edit tenant</DialogTitle>
            <DialogDescription>
              {editingTenant
                ? `${editingTenant.code} · ${editingTenant.name}`
                : 'Update tenant details'}
            </DialogDescription>
          </DialogHeader>
          {editingTenant ? (
            <form
              id="edit-tenant-form"
              key={editingTenant.id}
              onSubmit={handleUpdate}
              autoComplete="off"
              className="relative flex min-h-0 flex-1 flex-col"
            >
              <AutofillTrap />
              <div className="grid gap-3 px-4 py-3 sm:grid-cols-2 sm:px-5">
                {error ? <p className="alert-error sm:col-span-2">{error}</p> : null}
                <div className="grid gap-1.5">
                  <Label htmlFor="edit-tenant-code">Tenant code</Label>
                  <Input id="edit-tenant-code" value={editingTenant.code} disabled />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="edit-tenant-name">Company name *</Label>
                  <Input
                    id="edit-tenant-name"
                    name="name"
                    required
                    defaultValue={editingTenant.name}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="edit-tenant-trn">TRN</Label>
                  <Input
                    id="edit-tenant-trn"
                    name="trn"
                    defaultValue={editingTenant.trn ?? ''}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="edit-tenant-email">Email</Label>
                  <Input
                    id="edit-tenant-email"
                    name="email"
                    type="text"
                    inputMode="email"
                    autoComplete="off"
                    readOnly
                    onFocus={unlockOnFocus}
                    defaultValue={editingTenant.email ?? ''}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="edit-invoice-type">Invoice type</Label>
                  <Input
                    id="edit-invoice-type"
                    name="aspInvoiceType"
                    defaultValue={editingTenant.aspInvoiceType ?? ''}
                    placeholder="e.g. UAE_PINT"
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="edit-business-type">Business type</Label>
                  <Input
                    id="edit-business-type"
                    name="aspBusinessType"
                    defaultValue={editingTenant.aspBusinessType ?? ''}
                    placeholder="e.g. B2B"
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="edit-invoice-source">Invoice source</Label>
                  <Input
                    id="edit-invoice-source"
                    name="aspInvoiceSource"
                    defaultValue={editingTenant.aspInvoiceSource ?? ''}
                    placeholder="e.g. ERP"
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label>Status</Label>
                  <label className="field-check">
                    <input
                      name="isActive"
                      type="checkbox"
                      defaultChecked={editingTenant.isActive}
                    />
                    Active
                  </label>
                </div>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={closeEdit}>
                  Cancel
                </Button>
                <Button type="submit">Save changes</Button>
              </DialogFooter>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      {error && !showForm && !editingTenant ? (
        <p className="alert-error" role="alert">
          {error}
        </p>
      ) : null}

      <section className="page-filters" aria-label="Tenant filters">
        <form className="filter-bar" onSubmit={applySearch}>
          <div className="field filter-bar-search">
            <label htmlFor="tenant-search" className="field-label">
              Search
            </label>
            <input
              id="tenant-search"
              className="input"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Code, name, TRN…"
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
        {tenants.length === 0 ? (
          <div className="panel-empty">No tenants yet. Create one to get started.</div>
        ) : filteredTenants.length === 0 ? (
          <div className="panel-empty">No tenants match your search.</div>
        ) : (
          <div className="data-table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Tenant code</th>
                  <th>Company name</th>
                  <th>TRN</th>
                  <th className="cell-center">Integrations</th>
                  <th className="cell-status">Status</th>
                  <th className="cell-actions">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredTenants.map((t) => (
                  <tr key={t.id}>
                    <td className="cell-mono">{t.code}</td>
                    <td className="cell-wrap">{t.name}</td>
                    <td className="font-mono text-xs">{t.trn ?? '—'}</td>
                    <td className="cell-center tabular-nums">{t.integrations?.length ?? 0}</td>
                    <td className="cell-status">
                      <span className={`badge ${t.isActive ? 'badge-success' : 'badge-danger'}`}>
                        {t.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="cell-actions">
                      <div className="table-actions">
                        <Link
                          to={`/companies/${t.id}`}
                          className="btn-link"
                          title="View company details"
                        >
                          <Eye size={14} /> View
                        </Link>
                        <button
                          type="button"
                          onClick={() => openEdit(t)}
                          className="btn-link"
                          title="Edit tenant"
                        >
                          <Pencil size={14} /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => openLegalEntities(t)}
                          className="btn-link"
                          title="Manage legal entities"
                        >
                          <Building size={14} /> Legal entities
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

      <Dialog
        open={legalEntitiesTenant !== null}
        onOpenChange={(open) => {
          if (!open) closeLegalEntities();
        }}
      >
        <DialogContent
          showCloseButton
          className={`${appDialogContentClass} sm:max-w-5xl`}
        >
          <DialogHeader className={appDialogHeaderClass}>
            <DialogTitle>Legal entities</DialogTitle>
            <DialogDescription>
              {legalEntitiesTenant
                ? `${legalEntitiesTenant.code} · ${legalEntitiesTenant.name}`
                : 'Manage legal entities for this tenant'}
            </DialogDescription>
          </DialogHeader>

          {legalEntitiesTenant ? (
            !showLegalEntityForm ? (
              <>
                <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 py-3 sm:px-5">
                  {legalEntityError ? <p className="alert-error">{legalEntityError}</p> : null}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                      {legalEntitiesLoading
                        ? 'Loading…'
                        : `${legalEntities.length} entit${legalEntities.length === 1 ? 'y' : 'ies'}`}
                    </p>
                    <Button type="button" size="sm" onClick={openCreateLegalEntity}>
                      <Plus data-icon="inline-start" />
                      New legal entity
                    </Button>
                  </div>

                  {legalEntitiesLoading ? (
                    <div className="loading-state">Loading legal entities…</div>
                  ) : legalEntities.length === 0 ? (
                    <div className="panel-empty">
                      No legal entities yet. Create one to link integrations and ASP connections.
                    </div>
                  ) : (
                    <div className="min-w-0 overflow-hidden rounded-none border border-border">
                      <Table
                        className="table-fixed"
                        containerClassName="overflow-x-hidden"
                      >
                        <TableHeader>
                          <TableRow className="hover:bg-transparent">
                            <TableHead className="w-[12%]">Code</TableHead>
                            <TableHead className="w-[28%]">Name</TableHead>
                            <TableHead className="w-[18%] max-[720px]:hidden">TRN</TableHead>
                            <TableHead className="w-[22%] max-[720px]:hidden">Email</TableHead>
                            <TableHead className="w-[10%]">Status</TableHead>
                            <TableHead className="w-[10%]">Actions</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {legalEntities.map((entity) => (
                            <TableRow key={entity.id}>
                              <TableCell
                                className="truncate font-mono text-xs"
                                title={entity.code}
                              >
                                {entity.code}
                              </TableCell>
                              <TableCell
                                className="whitespace-normal break-words text-foreground"
                                title={entity.name}
                              >
                                {entity.name}
                              </TableCell>
                              <TableCell
                                className="truncate font-mono text-xs max-[720px]:hidden"
                                title={entity.trn ?? undefined}
                              >
                                {entity.trn ?? '—'}
                              </TableCell>
                              <TableCell
                                className="whitespace-normal break-all text-xs max-[720px]:hidden"
                                title={entity.email ?? undefined}
                              >
                                {entity.email ?? '—'}
                              </TableCell>
                              <TableCell>
                                <Badge
                                  variant={entity.isActive ? 'secondary' : 'destructive'}
                                  className={
                                    entity.isActive
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : undefined
                                  }
                                >
                                  {entity.isActive ? 'Active' : 'Inactive'}
                                </Badge>
                              </TableCell>
                              <TableCell>
                                <Button
                                  type="button"
                                  variant="link"
                                  size="sm"
                                  className="h-auto px-0"
                                  onClick={() => openEditLegalEntity(entity)}
                                >
                                  <Pencil data-icon="inline-start" />
                                  Edit
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                </div>

                <DialogFooter>
                  <Button type="button" variant="outline" onClick={closeLegalEntities}>
                    Close
                  </Button>
                </DialogFooter>
              </>
            ) : (
              <form
                key={editingLegalEntity?.id ?? 'new-legal-entity'}
                onSubmit={handleSaveLegalEntity}
                className="flex min-h-0 flex-1 flex-col"
              >
                <div className="grid gap-3 px-4 py-3 sm:grid-cols-2 sm:px-5">
                  {legalEntityError ? (
                    <p className="alert-error sm:col-span-2">{legalEntityError}</p>
                  ) : null}
                  <div className="grid gap-1.5">
                    <Label htmlFor="legal-entity-code">Code *</Label>
                    {editingLegalEntity ? (
                      <Input
                        id="legal-entity-code"
                        value={editingLegalEntity.code}
                        disabled
                      />
                    ) : (
                      <Input
                        id="legal-entity-code"
                        name="code"
                        required
                        placeholder="CM_DXB"
                      />
                    )}
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="legal-entity-name">Name *</Label>
                    <Input
                      id="legal-entity-name"
                      name="name"
                      required
                      placeholder="City Marine Dubai"
                      defaultValue={editingLegalEntity?.name ?? ''}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="legal-entity-trn">TRN</Label>
                    <Input
                      id="legal-entity-trn"
                      name="trn"
                      placeholder="100111456700003"
                      defaultValue={editingLegalEntity?.trn ?? ''}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="legal-entity-email">Email</Label>
                    <Input
                      id="legal-entity-email"
                      name="email"
                      type="email"
                      placeholder="finance@company.ae"
                      defaultValue={editingLegalEntity?.email ?? ''}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label>Status</Label>
                    <label className="field-check">
                      <input
                        name="isActive"
                        type="checkbox"
                        defaultChecked={editingLegalEntity?.isActive ?? true}
                      />
                      Active
                    </label>
                  </div>
                </div>
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={closeLegalEntityForm}>
                    Back
                  </Button>
                  <Button type="submit">
                    {editingLegalEntity ? 'Save changes' : 'Create legal entity'}
                  </Button>
                </DialogFooter>
              </form>
            )
          ) : null}
        </DialogContent>
      </Dialog>

      <ConfirmModal {...confirmProps} />
    </div>
  );
}
