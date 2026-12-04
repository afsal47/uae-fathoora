import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { lookup } from 'dns/promises';
import { isIP } from 'net';

export type AspUrlValidationOptions = {
  /** When true, enforce HTTPS even outside production (e.g. PRODUCTION env ASP config). */
  requireHttps?: boolean;
  /** Skip DNS resolution (config-time syntactic checks only). */
  skipDns?: boolean;
};

/**
 * Validates outbound ASP destinations against SSRF / DNS-rebinding patterns.
 */
@Injectable()
export class AspUrlValidator {
  private readonly logger = new Logger(AspUrlValidator.name);

  constructor(private readonly config: ConfigService) {}

  /**
   * Validate a configured ASP base or absolute endpoint URL.
   * Throws BadRequestException on failure.
   */
  async assertSafeUrl(
    rawUrl: string,
    options: AspUrlValidationOptions = {},
  ): Promise<URL> {
    const trimmed = rawUrl?.trim();
    if (!trimmed) {
      throw new BadRequestException('ASP URL is required.');
    }

    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new BadRequestException('ASP URL is invalid.');
    }

    if (parsed.username || parsed.password) {
      throw new BadRequestException('ASP URL must not include credentials.');
    }

    const isProd =
      (
        this.config.get<string>('NODE_ENV') ??
        process.env.NODE_ENV ??
        ''
      ).toLowerCase() === 'production';
    const requireHttps = options.requireHttps ?? isProd;

    if (requireHttps && parsed.protocol !== 'https:') {
      throw new BadRequestException(
        'ASP endpoints must use HTTPS in production (or PRODUCTION environment configs).',
      );
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new BadRequestException('ASP URL protocol must be http or https.');
    }

    const host = parsed.hostname.toLowerCase();
    if (!host) {
      throw new BadRequestException('ASP URL host is required.');
    }

    if (this.isBlockedHostname(host)) {
      throw new BadRequestException(
        `ASP URL host "${host}" is not allowed (localhost / private / metadata).`,
      );
    }

    const literalIp = isIP(host);
    if (literalIp && this.isBlockedIp(host)) {
      throw new BadRequestException(
        `ASP URL IP "${host}" is not allowed (private / link-local / metadata).`,
      );
    }

    if (!this.hostAllowedByAllowlist(host)) {
      throw new BadRequestException(
        `ASP URL host "${host}" is not on ASP_OUTBOUND_HOST_ALLOWLIST.`,
      );
    }

    if (!options.skipDns && !literalIp) {
      await this.assertResolvedAddressesSafe(host);
    }

    return parsed;
  }

  /**
   * Validate that a resolved request URL stays on the same origin as the trusted base.
   * Prevents open redirects / path tricks that escape the allowlisted origin.
   */
  async assertRequestUrl(
    requestUrl: string,
    trustedOrigin: string,
    options: AspUrlValidationOptions = {},
  ): Promise<URL> {
    const url = await this.assertSafeUrl(requestUrl, options);
    let origin: URL;
    try {
      origin = new URL(trustedOrigin);
    } catch {
      throw new BadRequestException('ASP trusted origin is invalid.');
    }
    if (url.origin !== origin.origin) {
      throw new BadRequestException(
        'ASP request URL origin does not match the configured ASP origin.',
      );
    }
    return url;
  }

  private hostAllowedByAllowlist(host: string): boolean {
    const raw = this.config.get<string>('ASP_OUTBOUND_HOST_ALLOWLIST')?.trim();
    if (!raw) {
      return true; // allowlist optional; blocklists still apply
    }
    const entries = raw
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
    if (entries.length === 0) return true;

    return entries.some((entry) => {
      if (entry.startsWith('*.')) {
        const suffix = entry.slice(1); // ".example.com"
        return host.endsWith(suffix) || host === entry.slice(2);
      }
      return host === entry;
    });
  }

  private isBlockedHostname(host: string): boolean {
    if (
      host === 'localhost' ||
      host === 'localhost.' ||
      host.endsWith('.localhost') ||
      host === '0.0.0.0' ||
      host === '::' ||
      host === '::1' ||
      host === '[::1]'
    ) {
      return true;
    }
    // Cloud metadata / link-local names
    if (
      host === 'metadata.google.internal' ||
      host === 'metadata' ||
      host.endsWith('.internal')
    ) {
      return true;
    }
    return false;
  }

  private async assertResolvedAddressesSafe(host: string) {
    let addresses: Array<{ address: string; family: number }>;
    try {
      addresses = await lookup(host, { all: true, verbatim: true });
    } catch (err) {
      this.logger.warn(
        `DNS lookup failed for ASP host ${host}: ${
          err instanceof Error ? err.message : 'unknown'
        }`,
      );
      throw new BadRequestException(
        `ASP URL host "${host}" could not be resolved.`,
      );
    }

    if (!addresses.length) {
      throw new BadRequestException(
        `ASP URL host "${host}" could not be resolved.`,
      );
    }

    for (const { address } of addresses) {
      if (this.isBlockedIp(address)) {
        throw new BadRequestException(
          `ASP URL host "${host}" resolves to blocked address ${address}.`,
        );
      }
    }
  }

  private isBlockedIp(ip: string): boolean {
    const normalized = ip.replace(/^\[|\]$/g, '').toLowerCase();

    // IPv4-mapped IPv6
    if (normalized.startsWith('::ffff:')) {
      return this.isBlockedIp(normalized.slice(7));
    }

    if (normalized === '::1' || normalized === '0:0:0:0:0:0:0:1') {
      return true;
    }

    // IPv6 ULA / link-local / site-local remnants
    if (
      normalized.startsWith('fc') ||
      normalized.startsWith('fd') ||
      normalized.startsWith('fe80:') ||
      normalized.startsWith('fec0:')
    ) {
      return true;
    }

    const v4 = normalized.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!v4) {
      // Unknown / non-v4 — block unless we can classify (conservative for production SSRF)
      return isIP(normalized) === 6
        ? normalized === '::' || normalized.startsWith('ff')
        : false;
    }

    const octets = v4.slice(1).map(Number);
    if (octets.some((o) => o > 255)) return true;
    const [a, b] = octets;

    // Loopback
    if (a === 127) return true;
    // "This" network / unspecified
    if (a === 0) return true;
    // RFC1918
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    // Link-local
    if (a === 169 && b === 254) return true;
    // Carrier-grade NAT
    if (a === 100 && b >= 64 && b <= 127) return true;
    // Multicast / reserved
    if (a >= 224) return true;
    // AWS/GCP/Azure metadata commonly 169.254.169.254 (already link-local)

    return false;
  }
}
