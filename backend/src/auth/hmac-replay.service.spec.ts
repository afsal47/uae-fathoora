import { HmacReplayService } from './hmac-replay.service';

describe('HmacReplayService', () => {
  it('allows first claim and rejects replay within TTL', () => {
    const service = new HmacReplayService();
    expect(service.claim('k1', 60_000)).toBe(true);
    expect(service.claim('k1', 60_000)).toBe(false);
    expect(service.claim('k2', 60_000)).toBe(true);
  });
});
