import { Injectable } from '@nestjs/common';

type Bucket = {
  count: number;
  resetAt: number;
};

/**
 * Process-local fixed-window rate limiter.
 * Suitable for single-instance hubs; multi-instance deployments should swap to Redis.
 */
@Injectable()
export class RateLimitService {
  private readonly buckets = new Map<string, Bucket>();

  /**
   * @returns remaining attempts in the window after this hit, or throws via caller check
   */
  hit(
    key: string,
    limit: number,
    windowMs: number,
  ): {
    allowed: boolean;
    remaining: number;
    retryAfterSec: number;
  } {
    const now = Date.now();
    this.prune(now);

    const current = this.buckets.get(key);
    if (!current || current.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + windowMs });
      return {
        allowed: true,
        remaining: Math.max(0, limit - 1),
        retryAfterSec: Math.ceil(windowMs / 1000),
      };
    }

    current.count += 1;
    const retryAfterSec = Math.max(
      1,
      Math.ceil((current.resetAt - now) / 1000),
    );
    if (current.count > limit) {
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    return {
      allowed: true,
      remaining: Math.max(0, limit - current.count),
      retryAfterSec,
    };
  }

  private prune(now: number) {
    if (this.buckets.size < 5_000) return;
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) {
        this.buckets.delete(key);
      }
    }
  }
}
