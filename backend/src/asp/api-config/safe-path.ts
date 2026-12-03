const PATH_SEGMENT = /^[A-Za-z_][A-Za-z0-9_]*$/;
const MAX_PATH_DEPTH = 12;

/**
 * Resolve a strict allowlisted dot-path against a plain object tree.
 * Rejects prototype pollution keys and non-identifier segments.
 */
export function getByPath(source: unknown, path: string): unknown {
  const segments = parseSafePath(path);
  let current: unknown = source;
  for (const segment of segments) {
    if (current == null || typeof current !== 'object') {
      return undefined;
    }
    if (Array.isArray(current)) {
      const index = Number(segment);
      if (!Number.isInteger(index) || index < 0 || String(index) !== segment) {
        return undefined;
      }
      current = current[index];
      continue;
    }
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

export function setByPath(
  target: Record<string, unknown>,
  path: string,
  value: unknown,
): void {
  const segments = parseSafePath(path);
  let current: Record<string, unknown> = target;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const segment = segments[i];
    const next = current[segment];
    if (next == null || typeof next !== 'object' || Array.isArray(next)) {
      current[segment] = {};
    }
    current = current[segment] as Record<string, unknown>;
  }
  current[segments[segments.length - 1]] = value;
}

export function parseSafePath(path: string): string[] {
  const trimmed = path?.trim();
  if (!trimmed) {
    throw new Error('Mapping path is required.');
  }
  if (trimmed.length > 200) {
    throw new Error('Mapping path is too long.');
  }
  const segments = trimmed.split('.');
  if (segments.length > MAX_PATH_DEPTH) {
    throw new Error(`Mapping path exceeds max depth ${MAX_PATH_DEPTH}.`);
  }
  for (const segment of segments) {
    if (
      !segment ||
      segment === '__proto__' ||
      segment === 'prototype' ||
      segment === 'constructor'
    ) {
      throw new Error(`Unsafe mapping path segment: ${segment || '(empty)'}`);
    }
    // Allow numeric indices for arrays after first segment validation via PATH_SEGMENT
    if (!PATH_SEGMENT.test(segment) && !/^\d+$/.test(segment)) {
      throw new Error(`Invalid mapping path segment: ${segment}`);
    }
  }
  return segments;
}

export function firstDefinedByPaths(
  source: unknown,
  paths: string[] | undefined,
): unknown {
  if (!paths?.length) return undefined;
  for (const path of paths) {
    try {
      const value = getByPath(source, path);
      if (value !== undefined && value !== null && value !== '') {
        return value;
      }
    } catch {
      /* skip invalid path */
    }
  }
  return undefined;
}
