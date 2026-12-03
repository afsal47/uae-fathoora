import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { AttachTrackingIdDto } from './attach-tracking-id.dto';

describe('AttachTrackingIdDto', () => {
  async function validateDto(plain: Record<string, unknown>) {
    const dto = plainToInstance(AttachTrackingIdDto, plain);
    return validate(dto);
  }

  it('accepts a valid trackingId', async () => {
    const errors = await validateDto({ trackingId: 'trk-INV-1001' });
    expect(errors).toHaveLength(0);
  });

  it('rejects missing trackingId', async () => {
    const errors = await validateDto({});
    expect(errors.some((e) => e.property === 'trackingId')).toBe(true);
  });

  it('rejects blank trackingId', async () => {
    const errors = await validateDto({ trackingId: '   ' });
    expect(errors.some((e) => e.property === 'trackingId')).toBe(true);
  });

  it('rejects trackingId longer than 100 chars', async () => {
    const errors = await validateDto({ trackingId: 'x'.repeat(101) });
    expect(errors.some((e) => e.property === 'trackingId')).toBe(true);
  });
});
