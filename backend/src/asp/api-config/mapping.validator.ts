import { BadRequestException } from '@nestjs/common';
import {
  ALLOWED_AUTH_TYPES,
  ALLOWED_HTTP_METHODS,
  ALLOWED_STATUS_HTTP_METHODS,
  ALLOWED_TRANSFORM_OPS,
  AuthConfig,
  BodyFieldMapping,
  HeaderMapping,
  ParsedIntegrationMappings,
  QueryParamMapping,
  RequestMappingConfig,
  ResponseMappingConfig,
  TransformOp,
} from './mapping.types';
import { parseSafePath } from './safe-path';

const FORBIDDEN_PATTERN =
  /\b(eval|Function|require|process|exec|spawn)\b|import\s*\(|\b(SELECT|INSERT|UPDATE|DELETE|DROP)\s|;\s*--|javascript:/i;

/** Hub fields that are already Base64 — `op: base64` would double-encode. */
const PRE_ENCODED_SOURCE_PATHS = new Set(['pint.xmlBase64']);

function assertNoExecutable(raw: string, label: string) {
  if (FORBIDDEN_PATTERN.test(raw)) {
    throw new BadRequestException(
      `${label} contains disallowed executable or SQL-like content.`,
    );
  }
}

function assertCompatibleFromOp(
  from: string | undefined,
  op: TransformOp,
  label: string,
) {
  if (!from) return;
  if (PRE_ENCODED_SOURCE_PATHS.has(from.trim()) && op === 'base64') {
    throw new BadRequestException(
      `${label}: cannot use op "base64" with already-encoded source "${from.trim()}". ` +
        `Use op "copy" with "${from.trim()}", or op "base64" with "pint.xml".`,
    );
  }
}

function parseJsonObject(
  raw: string | null | undefined,
  label: string,
): unknown {
  if (raw == null || !String(raw).trim()) return null;
  const text = String(raw).trim();
  assertNoExecutable(text, label);
  try {
    return JSON.parse(text);
  } catch {
    throw new BadRequestException(`${label} must be valid JSON.`);
  }
}

function asOp(value: unknown, fallback: TransformOp = 'copy'): TransformOp {
  const op = String(value ?? fallback).trim() as TransformOp;
  if (!ALLOWED_TRANSFORM_OPS.includes(op)) {
    throw new BadRequestException(
      `Transform op "${op}" is not allowlisted. Allowed: ${ALLOWED_TRANSFORM_OPS.join(', ')}`,
    );
  }
  return op;
}

function validateHeaderMappings(
  raw: unknown,
  label = 'headerMappings',
): HeaderMapping[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) {
    throw new BadRequestException(`${label} must be an array.`);
  }
  return raw.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new BadRequestException(`${label}[${index}] must be an object.`);
    }
    const row = item as Record<string, unknown>;
    const name = String(row.name ?? '').trim();
    if (!name || name.length > 100) {
      throw new BadRequestException(`${label}[${index}].name is invalid.`);
    }
    if (row.from != null) parseSafePath(String(row.from));
    if (row.value != null)
      assertNoExecutable(String(row.value), `${label}[${index}].value`);
    const from = row.from != null ? String(row.from) : undefined;
    const op = asOp(row.op, row.from ? 'copy' : 'static');
    assertCompatibleFromOp(from, op, `${label}[${index}]`);
    return {
      name,
      value: row.value != null ? String(row.value) : undefined,
      from,
      op,
    };
  });
}

function validateQueryMappings(
  raw: unknown,
  label = 'requestMapping.query',
): QueryParamMapping[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) {
    throw new BadRequestException(`${label} must be an array.`);
  }
  return raw.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new BadRequestException(`${label}[${index}] must be an object.`);
    }
    const row = item as Record<string, unknown>;
    const name = String(row.name ?? '').trim();
    if (!name || name.length > 100) {
      throw new BadRequestException(`${label}[${index}].name is invalid.`);
    }
    if (row.from != null) parseSafePath(String(row.from));
    if (row.value != null)
      assertNoExecutable(String(row.value), `${label}[${index}].value`);
    if (row.template != null) {
      assertNoExecutable(String(row.template), `${label}[${index}].template`);
    }
    const from = row.from != null ? String(row.from) : undefined;
    const op = asOp(row.op, row.from || row.template ? 'copy' : 'static');
    assertCompatibleFromOp(from, op, `${label}[${index}]`);
    return {
      name,
      value: row.value != null ? String(row.value) : undefined,
      from,
      template: row.template != null ? String(row.template) : undefined,
      op,
    };
  });
}

function validateBodyMappings(
  raw: unknown,
  label = 'requestMapping.body',
): BodyFieldMapping[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) {
    throw new BadRequestException(`${label} must be an array.`);
  }
  return raw.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new BadRequestException(`${label}[${index}] must be an object.`);
    }
    const row = item as Record<string, unknown>;
    const path = String(row.path ?? '').trim();
    parseSafePath(path);
    if (row.from != null) parseSafePath(String(row.from));
    if (Array.isArray(row.fromPaths)) {
      for (const p of row.fromPaths) parseSafePath(String(p));
    }
    if (row.template != null) {
      assertNoExecutable(String(row.template), `${label}[${index}].template`);
    }
    const from = row.from != null ? String(row.from) : undefined;
    const op = asOp(
      row.op,
      row.from || row.fromPaths || row.template ? 'copy' : 'static',
    );
    assertCompatibleFromOp(from, op, `${label}[${index}]`);
    return {
      path,
      value: row.value as string | number | boolean | null | undefined,
      from,
      fromPaths: Array.isArray(row.fromPaths)
        ? row.fromPaths.map((p) => String(p))
        : undefined,
      separator: row.separator != null ? String(row.separator) : undefined,
      template: row.template != null ? String(row.template) : undefined,
      op,
    };
  });
}

function validateRequestMapping(
  raw: unknown,
  label = 'requestMapping',
): RequestMappingConfig {
  if (raw == null) return { format: 'json', body: [], query: [], required: [] };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestException(`${label} must be an object.`);
  }
  const obj = raw as Record<string, unknown>;
  const format = String(obj.format ?? 'json').toLowerCase();
  if (format !== 'json' && format !== 'xml-wrap') {
    throw new BadRequestException(`${label}.format must be json or xml-wrap.`);
  }
  const required = Array.isArray(obj.required)
    ? obj.required.map((r) => {
        parseSafePath(String(r));
        return String(r);
      })
    : [];
  return {
    format: format,
    required,
    body: validateBodyMappings(obj.body, `${label}.body`),
    query: validateQueryMappings(obj.query, `${label}.query`),
  };
}

function validateResponseMapping(raw: unknown): ResponseMappingConfig {
  if (raw == null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestException('responseMapping must be an object.');
  }
  const obj = raw as Record<string, unknown>;
  const extractor = (key: string) => {
    const value = obj[key];
    if (value == null) return undefined;
    if (typeof value !== 'object' || Array.isArray(value)) {
      throw new BadRequestException(
        `responseMapping.${key} must be an object.`,
      );
    }
    const paths = (value as { paths?: unknown }).paths;
    if (!Array.isArray(paths) || paths.length === 0) {
      throw new BadRequestException(
        `responseMapping.${key}.paths must be a non-empty array.`,
      );
    }
    for (const p of paths) parseSafePath(String(p));
    return { paths: paths.map((p) => String(p)) };
  };

  let status: ResponseMappingConfig['status'];
  if (obj.status != null) {
    if (typeof obj.status !== 'object' || Array.isArray(obj.status)) {
      throw new BadRequestException(
        'responseMapping.status must be an object.',
      );
    }
    const s = obj.status as Record<string, unknown>;
    if (s.path != null) parseSafePath(String(s.path));
    if (Array.isArray(s.paths)) {
      for (const p of s.paths) parseSafePath(String(p));
    }
    status = {
      path: s.path != null ? String(s.path) : undefined,
      paths: Array.isArray(s.paths) ? s.paths.map((p) => String(p)) : undefined,
      map:
        s.map && typeof s.map === 'object' && !Array.isArray(s.map)
          ? Object.fromEntries(
              Object.entries(s.map as Record<string, unknown>).map(([k, v]) => [
                k,
                String(v),
              ]),
            )
          : undefined,
      default: s.default != null ? String(s.default) : undefined,
    };
  }

  const acceptedHttpStatuses = Array.isArray(obj.acceptedHttpStatuses)
    ? obj.acceptedHttpStatuses
        .map((n) => Number(n))
        .filter((n) => Number.isFinite(n))
    : undefined;

  return {
    aspReferenceId: extractor('aspReferenceId'),
    aspMessageId: extractor('aspMessageId'),
    documentId: extractor('documentId'),
    companyId: extractor('companyId'),
    rejectionReason: extractor('rejectionReason'),
    errorMessage: extractor('errorMessage'),
    status,
    acceptedHttpStatuses,
  };
}

function validateAuthConfig(raw: unknown): AuthConfig {
  if (raw == null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new BadRequestException('authConfig must be an object.');
  }
  const obj = raw as Record<string, unknown>;
  const text = JSON.stringify(obj);
  assertNoExecutable(text, 'authConfig');
  if (obj.staticHeaders != null) {
    if (
      typeof obj.staticHeaders !== 'object' ||
      Array.isArray(obj.staticHeaders)
    ) {
      throw new BadRequestException(
        'authConfig.staticHeaders must be an object.',
      );
    }
  }
  return obj;
}

export function parseAndValidateMappings(input: {
  authType?: string | null;
  authConfigJson?: string | null;
  httpMethod?: string | null;
  contentType?: string | null;
  statusHttpMethod?: string | null;
  statusContentType?: string | null;
  retryMaxAttempts?: number | null;
  retryBackoffMs?: number | null;
  headerMappingsJson?: string | null;
  statusHeaderMappingsJson?: string | null;
  requestMappingJson?: string | null;
  statusRequestMappingJson?: string | null;
  responseMappingJson?: string | null;
}): ParsedIntegrationMappings {
  const authTypeRaw = String(input.authType ?? 'NONE')
    .trim()
    .toUpperCase();
  if (
    !ALLOWED_AUTH_TYPES.includes(
      authTypeRaw as (typeof ALLOWED_AUTH_TYPES)[number],
    )
  ) {
    throw new BadRequestException(
      `authType "${authTypeRaw}" is not supported. Allowed: ${ALLOWED_AUTH_TYPES.join(', ')}`,
    );
  }

  const httpMethodRaw = String(input.httpMethod ?? 'POST')
    .trim()
    .toUpperCase();
  if (
    !ALLOWED_HTTP_METHODS.includes(
      httpMethodRaw as (typeof ALLOWED_HTTP_METHODS)[number],
    )
  ) {
    throw new BadRequestException(
      `httpMethod "${httpMethodRaw}" is not supported. Allowed: ${ALLOWED_HTTP_METHODS.join(', ')}`,
    );
  }

  // Default GET preserves legacy status polling when statusHttpMethod is unset/null.
  const statusHttpMethodRaw = String(input.statusHttpMethod ?? 'GET')
    .trim()
    .toUpperCase();
  if (
    !ALLOWED_STATUS_HTTP_METHODS.includes(
      statusHttpMethodRaw as (typeof ALLOWED_STATUS_HTTP_METHODS)[number],
    )
  ) {
    throw new BadRequestException(
      `statusHttpMethod "${statusHttpMethodRaw}" is not supported. Allowed: ${ALLOWED_STATUS_HTTP_METHODS.join(', ')}`,
    );
  }

  const retryMaxAttempts = Math.max(
    0,
    Math.min(5, Number(input.retryMaxAttempts ?? 0) || 0),
  );
  const retryBackoffMs = Math.max(
    0,
    Math.min(60_000, Number(input.retryBackoffMs ?? 1000) || 1000),
  );

  return {
    authType: authTypeRaw as ParsedIntegrationMappings['authType'],
    authConfig: validateAuthConfig(
      parseJsonObject(input.authConfigJson, 'authConfigJson'),
    ),
    httpMethod: httpMethodRaw as ParsedIntegrationMappings['httpMethod'],
    contentType:
      String(input.contentType ?? 'application/json').trim() ||
      'application/json',
    statusHttpMethod:
      statusHttpMethodRaw as ParsedIntegrationMappings['statusHttpMethod'],
    statusContentType:
      String(input.statusContentType ?? 'application/json').trim() ||
      'application/json',
    retryMaxAttempts,
    retryBackoffMs,
    headerMappings: validateHeaderMappings(
      parseJsonObject(input.headerMappingsJson, 'headerMappingsJson') ?? [],
      'headerMappings',
    ),
    statusHeaderMappings: validateHeaderMappings(
      parseJsonObject(
        input.statusHeaderMappingsJson,
        'statusHeaderMappingsJson',
      ) ?? [],
      'statusHeaderMappings',
    ),
    requestMapping: validateRequestMapping(
      parseJsonObject(input.requestMappingJson, 'requestMappingJson'),
      'requestMapping',
    ),
    statusRequestMapping: validateRequestMapping(
      parseJsonObject(
        input.statusRequestMappingJson,
        'statusRequestMappingJson',
      ),
      'statusRequestMapping',
    ),
    responseMapping: validateResponseMapping(
      parseJsonObject(input.responseMappingJson, 'responseMappingJson'),
    ),
  };
}

/** Public validate used by admin APIs — throws BadRequestException on failure. */
export function validateMappingPayloads(dto: {
  authType?: string;
  authConfigJson?: string;
  httpMethod?: string;
  contentType?: string;
  statusHttpMethod?: string;
  statusContentType?: string;
  retryMaxAttempts?: number;
  retryBackoffMs?: number;
  headerMappingsJson?: string;
  statusHeaderMappingsJson?: string;
  requestMappingJson?: string;
  statusRequestMappingJson?: string;
  responseMappingJson?: string;
}): ParsedIntegrationMappings {
  return parseAndValidateMappings(dto);
}
