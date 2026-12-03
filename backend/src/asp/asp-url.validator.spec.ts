import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AspUrlValidator } from './asp-url.validator';

describe('AspUrlValidator', () => {
  const make = (env: Record<string, string | undefined> = {}) => {
    const config = {
      get: (key: string) => env[key],
    } as ConfigService;
    return new AspUrlValidator(config);
  };

  it('rejects localhost and private IPs', async () => {
    const v = make({ NODE_ENV: 'development' });
    await expect(v.assertSafeUrl('http://127.0.0.1/api', { skipDns: true })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      v.assertSafeUrl('http://192.168.1.10/api', { skipDns: true }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      v.assertSafeUrl('http://169.254.169.254/latest/meta-data/', { skipDns: true }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      v.assertSafeUrl('http://localhost:3000/api', { skipDns: true }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('requires HTTPS in production', async () => {
    const v = make({ NODE_ENV: 'production' });
    await expect(
      v.assertSafeUrl('http://asp.example.com/submit', { skipDns: true }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      v.assertSafeUrl('https://asp.example.com/submit', { skipDns: true }),
    ).resolves.toMatchObject({ protocol: 'https:' });
  });

  it('enforces outbound host allowlist when configured', async () => {
    const v = make({
      NODE_ENV: 'production',
      ASP_OUTBOUND_HOST_ALLOWLIST: 'asp.evatra.example,*.peppol.test',
    });
    await expect(
      v.assertSafeUrl('https://evil.example/x', { skipDns: true }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      v.assertSafeUrl('https://asp.evatra.example/x', { skipDns: true }),
    ).resolves.toBeTruthy();
    await expect(
      v.assertSafeUrl('https://a.peppol.test/x', { skipDns: true }),
    ).resolves.toBeTruthy();
  });

  it('rejects credentialed URLs and origin mismatch', async () => {
    const v = make({ NODE_ENV: 'production' });
    await expect(
      v.assertSafeUrl('https://user:pass@asp.example.com/', { skipDns: true }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      v.assertRequestUrl(
        'https://other.example/path',
        'https://asp.example.com',
        { skipDns: true },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
