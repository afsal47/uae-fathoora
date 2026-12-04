import { ConfigService } from '@nestjs/config';
import type {
  AspAdapterEndpointDefaults,
  AspAdapterSetupProfile,
} from '../../asp.types';

/**
 * EVATRA-owned hub settings. Another ASP = another adapter with its own defaults.
 * Admin connections only store tenant secrets (apiKey + portal email).
 */
export const EVATRA_PATHS = {
  login: '/auth/login',
  /** Empty → runtime uses baseUrl itself as the full submit URL. */
  invoiceSubmit: '',
  status: '/invoice/get-document-status-by-tracking',
  retryTdd: '/peppol/tdd/retry-failed',
  getTdd: '/peppol/get-tdd',
  withdrawTdd: '/peppol/tdd/withdraw',
  invalidDocuments: '/peppol/invalid-documents',
  invoiceMlsList: '/peppol/invoice-mls-list',
  tddMlsList: '/peppol/tdd-mls-list',
  invoiceDelete: '/invoice/erp/{documentId}',
  invoiceDeleteBulk: '/invoice/erp/delete',
} as const;

export function resolveEvatraBaseUrl(
  environment: string,
  config: ConfigService,
): string {
  const env = (environment ?? 'PRODUCTION').trim().toUpperCase();
  const specific =
    env === 'SANDBOX'
      ? config.get<string>('EVATRA_SANDBOX_BASE_URL')
      : config.get<string>('EVATRA_PRODUCTION_BASE_URL');
  const shared = config.get<string>('EVATRA_BASE_URL');
  return (specific?.trim() || shared?.trim() || '');
}

export function buildEvatraSetupProfile(
  config: ConfigService,
): AspAdapterSetupProfile {
  return {
    authType: 'LOGIN_JWT',
    hubLocal: false,
    connectionHint:
      'EVATRA adapter — enter R-Auth API key + portal email only. Base URL, login/submit/status paths, and validation rules are owned by the Evatra adapter (backend env / code).',
    connectionCredentialFields: [
      {
        name: 'apiKey',
        label: 'API key',
        inputType: 'password',
        required: true,
        secret: true,
      },
      {
        name: 'email',
        label: 'Portal email',
        inputType: 'email',
        required: true,
        secret: false,
      },
    ],
    resolveEndpoints(environment: string): AspAdapterEndpointDefaults {
      return {
        baseUrl: resolveEvatraBaseUrl(environment, config),
        loginPath: EVATRA_PATHS.login,
        invoiceSubmitPath: EVATRA_PATHS.invoiceSubmit,
        statusPath: EVATRA_PATHS.status,
        retryTddPath: EVATRA_PATHS.retryTdd,
        getTddPath: EVATRA_PATHS.getTdd,
        withdrawTddPath: EVATRA_PATHS.withdrawTdd,
        invalidDocumentsPath: EVATRA_PATHS.invalidDocuments,
        invoiceMlsListPath: EVATRA_PATHS.invoiceMlsList,
        tddMlsListPath: EVATRA_PATHS.tddMlsList,
        invoiceDeletePath: EVATRA_PATHS.invoiceDelete,
        invoiceDeleteBulkPath: EVATRA_PATHS.invoiceDeleteBulk,
        timeoutMs: 30_000,
      };
    },
  };
}
