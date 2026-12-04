import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

const PREFIX = 'enc:v1:';

/**
 * AES-256-GCM encryption for secrets at rest (ASP credentials, integration apiSecret).
 *
 * Key resolution order:
 * 1. SECRETS_MASTER_KEY (required in production)
 * 2. backend/.data/secrets.key (local/dev auto-create)
 */
@Injectable()
export class SecretsCryptoService implements OnModuleInit {
  private readonly logger = new Logger(SecretsCryptoService.name);
  private key: Buffer | null = null;

  constructor(private readonly config: ConfigService) {}

  onModuleInit() {
    // Eagerly resolve so production misconfig fails at boot, not mid-request.
    this.getKey();
  }

  encrypt(plaintext: string | null | undefined): string | null | undefined {
    if (plaintext == null || plaintext === '') {
      return plaintext;
    }
    if (plaintext.startsWith(PREFIX)) {
      return plaintext;
    }

    const key = this.getKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();

    return `${PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  decrypt(value: string | null | undefined): string | null | undefined {
    if (value == null || value === '') {
      return value;
    }
    // Legacy plaintext rows still work until re-saved
    if (!value.startsWith(PREFIX)) {
      return value;
    }

    const parts = value.split(':');
    // enc:v1:<iv>:<tag>:<data>
    const ivHex = parts[2];
    const tagHex = parts[3];
    const dataHex = parts[4];
    if (!ivHex || !tagHex || !dataHex) {
      throw new Error('Invalid encrypted secret format.');
    }

    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.getKey(),
      Buffer.from(ivHex, 'hex'),
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  }

  mask(value: string | null | undefined, visible = 8): string | null {
    if (value == null) {
      return null;
    }
    let plain: string;
    try {
      plain = this.decrypt(value) ?? value;
    } catch (err) {
      this.logger.warn(
        `Cannot decrypt secret for display (${err instanceof Error ? err.message : 'unknown'}). ` +
          'Restore SECRETS_MASTER_KEY / .data/secrets.key or re-save the secret in admin.',
      );
      return '****';
    }
    if (plain.length <= visible) {
      return '****';
    }
    return `${plain.slice(0, visible)}…****`;
  }

  private getKey(): Buffer {
    if (!this.key) {
      this.key = this.loadKey();
    }
    return this.key;
  }

  private loadKey(): Buffer {
    const isProd =
      (
        this.config.get<string>('NODE_ENV') ??
        process.env.NODE_ENV ??
        ''
      ).toLowerCase() === 'production';

    const master = this.config.get<string>('SECRETS_MASTER_KEY')?.trim();
    const filePath = join(process.cwd(), '.data', 'secrets.key');
    const fileExists = existsSync(filePath);

    if (isProd) {
      if (!master) {
        throw new Error(
          'SECRETS_MASTER_KEY must be set in production. ' +
            'Do not rely on auto-generated .data/secrets.key for shared databases.',
        );
      }
      if (fileExists) {
        this.logger.warn(
          'Production is using SECRETS_MASTER_KEY. Ensure DB secrets were encrypted with this key (not a leftover .data/secrets.key).',
        );
      }
      return createHash('sha256').update(master).digest();
    }

    // Dev: prefer existing file so previously encrypted local rows keep decrypting.
    // Older builds ignored SECRETS_MASTER_KEY and always used .data/secrets.key.
    if (fileExists) {
      if (master) {
        this.logger.warn(
          'Both SECRETS_MASTER_KEY and .data/secrets.key are present. ' +
            'Using .data/secrets.key for local compatibility. ' +
            'To migrate: re-save secrets after removing the file, or set SECRETS_MASTER_KEY to the file contents.',
        );
      }
      const raw = readFileSync(filePath, 'utf8').trim();
      return createHash('sha256').update(raw).digest();
    }

    if (master) {
      return createHash('sha256').update(master).digest();
    }

    return this.createDevKeyFile(filePath);
  }

  private createDevKeyFile(filePath: string): Buffer {
    const dir = join(process.cwd(), '.data');
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }

    const generated = randomBytes(32).toString('hex');
    writeFileSync(filePath, generated, { encoding: 'utf8', mode: 0o600 });
    this.logger.log(
      'Created .data/secrets.key for encrypting secrets (do not commit this file). ' +
        'For production, set SECRETS_MASTER_KEY explicitly instead.',
    );
    return createHash('sha256').update(generated).digest();
  }
}
