/**
 * Transport-level ASP failures (timeout / network / abort).
 * `ambiguous` means the request may already have reached the ASP — do not auto-resubmit.
 */
export class AspTransportError extends Error {
  constructor(
    message: string,
    readonly code: 'TIMEOUT' | 'NETWORK' | 'ABORTED',
    readonly ambiguous: boolean,
  ) {
    super(message);
    this.name = 'AspTransportError';
  }
}

export function isAbortLikeError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const name = 'name' in error ? String(error.name) : '';
  const message =
    'message' in error && typeof error.message === 'string'
      ? error.message.toLowerCase()
      : '';
  return (
    name === 'TimeoutError' ||
    name === 'AbortError' ||
    message.includes('aborted') ||
    message.includes('timed out') ||
    message.includes('timeout')
  );
}

export function isNetworkLikeError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const message =
    'message' in error && typeof error.message === 'string'
      ? error.message.toLowerCase()
      : '';
  return (
    message.includes('fetch failed') ||
    message.includes('econnreset') ||
    message.includes('econnrefused') ||
    message.includes('enotfound') ||
    message.includes('socket') ||
    message.includes('network')
  );
}
