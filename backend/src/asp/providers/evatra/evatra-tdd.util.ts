import {
  TAX_REPORTING_STATUS,
  TaxReportingStatus,
} from '../../status/internal-status';
import { AspMlsItem, AspTddDetailResult } from '../../asp.types';

/** Snapshot Hub stores under aspResponse.hubTdd for status polling. */
export type HubTddSnapshot = {
  tddId?: string;
  status?: string;
  lastError?: string | null;
  invoiceInstanceIdentifier?: string;
  tddInstanceIdentifier?: string;
  syncedAt: string;
};

const GENERIC_TDD_MESSAGE =
  /\b(peppol\s+)?tdd\s+detail\s+retrieved\b|\bretrieved\s+for\s+invoiceid\b/i;

export function isGenericTddMessage(message?: string | null): boolean {
  const text = message?.trim();
  if (!text) return true;
  return GENERIC_TDD_MESSAGE.test(text);
}

export function mapTddStatusToTaxReporting(
  tddStatus?: string | null,
): TaxReportingStatus | null {
  const status = (tddStatus ?? '').trim().toUpperCase();
  if (!status) return null;

  if (
    status.includes('FAIL') ||
    status.includes('ERROR') ||
    status === 'NACK' ||
    status === 'REJECTED'
  ) {
    return TAX_REPORTING_STATUS.FAILED;
  }

  if (
    status.includes('WITHDRAW') ||
    status.includes('CANCEL') ||
    status === 'VOID'
  ) {
    return TAX_REPORTING_STATUS.REJECTED;
  }

  if (
    status.includes('COMPLETE') ||
    status.includes('SUCCESS') ||
    status === 'REPORTED' ||
    status === 'ACCEPTED' ||
    status === 'ACK' ||
    status === 'DELIVERED'
  ) {
    return TAX_REPORTING_STATUS.REPORTED;
  }

  return TAX_REPORTING_STATUS.PENDING;
}

export function formatMlsErrorLines(items: AspMlsItem[] | undefined): string | null {
  if (!items?.length) return null;
  const parts: string[] = [];
  for (const item of items) {
    for (const line of item.errorLines ?? []) {
      const code = line.responseCode || line.statusReasonCode;
      const description = line.description?.trim();
      const field = line.errorField?.trim();
      if (!description && !code) continue;
      const prefix = [code, field].filter(Boolean).join('/');
      parts.push(prefix ? `${prefix}: ${description ?? ''}`.trim() : description!);
    }
  }
  return parts.length > 0 ? parts.join('\n').slice(0, 2000) : null;
}

export function resolveTddLastError(params: {
  tdd?: Pick<AspTddDetailResult, 'status' | 'message'> | null;
  mlsItems?: AspMlsItem[];
  previousLastError?: string | null;
}): string | null {
  const fromMls = formatMlsErrorLines(params.mlsItems);
  if (fromMls) return fromMls;

  const message = params.tdd?.message?.trim() || null;
  if (message && !isGenericTddMessage(message)) {
    return message.slice(0, 2000);
  }

  const tax = mapTddStatusToTaxReporting(params.tdd?.status);
  if (tax === TAX_REPORTING_STATUS.FAILED) {
    return (
      params.previousLastError?.trim() ||
      `TDD failed (${params.tdd?.status ?? 'TDD_FAILED'}); no reason returned by ASP.`
    );
  }

  return params.previousLastError?.trim() || null;
}

export function buildHubTddSnapshot(params: {
  tdd: AspTddDetailResult;
  mlsItems?: AspMlsItem[];
  previous?: HubTddSnapshot | null;
}): HubTddSnapshot {
  const lastError = resolveTddLastError({
    tdd: params.tdd,
    mlsItems: params.mlsItems,
    previousLastError: params.previous?.lastError,
  });

  return {
    tddId: params.tdd.tddId?.trim() || params.previous?.tddId,
    status: params.tdd.status?.trim() || params.previous?.status,
    lastError,
    invoiceInstanceIdentifier:
      params.tdd.invoiceInstanceIdentifier?.trim() ||
      params.previous?.invoiceInstanceIdentifier,
    tddInstanceIdentifier:
      params.tdd.tddInstanceIdentifier?.trim() ||
      params.previous?.tddInstanceIdentifier,
    syncedAt: new Date().toISOString(),
  };
}

export function readHubTddFromAspResponse(
  raw?: string | null,
): HubTddSnapshot | null {
  if (!raw?.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const hubTdd = parsed.hubTdd;
    if (!hubTdd || typeof hubTdd !== 'object' || Array.isArray(hubTdd)) {
      return null;
    }
    const row = hubTdd as Record<string, unknown>;
    return {
      tddId: typeof row.tddId === 'string' ? row.tddId : undefined,
      status: typeof row.status === 'string' ? row.status : undefined,
      lastError:
        typeof row.lastError === 'string' || row.lastError === null
          ? (row.lastError as string | null)
          : undefined,
      invoiceInstanceIdentifier:
        typeof row.invoiceInstanceIdentifier === 'string'
          ? row.invoiceInstanceIdentifier
          : undefined,
      tddInstanceIdentifier:
        typeof row.tddInstanceIdentifier === 'string'
          ? row.tddInstanceIdentifier
          : undefined,
      syncedAt:
        typeof row.syncedAt === 'string'
          ? row.syncedAt
          : new Date(0).toISOString(),
    };
  } catch {
    return null;
  }
}

export function mergeHubTddIntoAspResponse(
  rawAspResponse: string | null | undefined,
  snapshot: HubTddSnapshot,
): string {
  let base: Record<string, unknown> = {};
  if (rawAspResponse?.trim()) {
    try {
      const parsed = JSON.parse(rawAspResponse) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        base = parsed as Record<string, unknown>;
      }
    } catch {
      base = {};
    }
  }
  return JSON.stringify({
    ...base,
    hubTdd: snapshot,
  });
}
