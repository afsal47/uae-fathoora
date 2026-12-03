import { Injectable } from '@nestjs/common';

/**
 * Rejects reused HMAC (apiKey + timestamp + signature) within the validation window.
 */
@Injectable()
export class HmacReplayService {
  private readonly seen = new Map<string, number>();

  /**
   * @returns false when this exact request was already accepted (replay)
   */
  claim(key: string, ttlMs: number): boolean {
    const now = Date.now();
    this.prune(now);

    const existing = this.seen.get(key);
    if (existing && existing > now) {
      return false;
    }
    this.seen.set(key, now + ttlMs);
    return true;
  }

  private prune(now: number) {
    if (this.seen.size < 10_000) return;
    for (const [key, expiresAt] of this.seen) {
      if (expiresAt <= now) {
        this.seen.delete(key);
      }
    }
  }
}
