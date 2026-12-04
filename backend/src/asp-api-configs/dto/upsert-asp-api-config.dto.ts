import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ALLOWED_AUTH_TYPES,
  type AspAuthType,
} from '../../asp/api-config/mapping.types';

export class UpsertAspApiConfigDto {
  @ApiProperty({ enum: ['SANDBOX', 'PRODUCTION'] })
  @IsIn(['SANDBOX', 'PRODUCTION'])
  environment!: 'SANDBOX' | 'PRODUCTION';

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  baseUrl?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  loginPath?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  invoiceSubmitPath?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  statusPath?: string;

  @ApiPropertyOptional({
    enum: ['GET', 'POST', 'PUT', 'PATCH'],
    default: 'POST',
  })
  @IsOptional()
  @IsIn(['GET', 'POST', 'PUT', 'PATCH'])
  httpMethod?: 'GET' | 'POST' | 'PUT' | 'PATCH';

  @ApiPropertyOptional({
    enum: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    default: 'GET',
    description:
      'HTTP method for status polling. Defaults to GET for backward compatibility.',
  })
  @IsOptional()
  @IsIn(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
  statusHttpMethod?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

  @ApiPropertyOptional({
    enum: [...ALLOWED_AUTH_TYPES],
  })
  @IsOptional()
  @IsIn([...ALLOWED_AUTH_TYPES])
  authType?: AspAuthType;

  /** Non-secret auth settings as JSON string. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  authConfigJson?: string;

  @ApiPropertyOptional({ default: 'application/json' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  contentType?: string;

  @ApiPropertyOptional({
    default: 'application/json',
    description: 'Content-Type for status polling request bodies.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  statusContentType?: string;

  @ApiPropertyOptional({ default: 30000 })
  @IsOptional()
  @IsInt()
  @Min(1000)
  @Max(120000)
  timeoutMs?: number;

  @ApiPropertyOptional({
    default: 0,
    description: 'Extra retries after first attempt (0–5).',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(5)
  retryMaxAttempts?: number;

  @ApiPropertyOptional({ default: 1000 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60000)
  retryBackoffMs?: number;

  @ApiPropertyOptional({ description: 'JSON array of submit header mappings.' })
  @IsOptional()
  @IsString()
  headerMappingsJson?: string;

  @ApiPropertyOptional({
    description:
      'JSON array of status-poll header mappings (separate from submit).',
  })
  @IsOptional()
  @IsString()
  statusHeaderMappingsJson?: string;

  @ApiPropertyOptional({
    description: 'JSON submit request body mapping (allowlisted ops only).',
  })
  @IsOptional()
  @IsString()
  requestMappingJson?: string;

  @ApiPropertyOptional({
    description:
      'JSON status-poll request body/query mapping (allowlisted ops only). Separate from submit.',
  })
  @IsOptional()
  @IsString()
  statusRequestMappingJson?: string;

  @ApiPropertyOptional({
    description: 'JSON response extraction / status mapping.',
  })
  @IsOptional()
  @IsString()
  responseMappingJson?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  /** Optional actor label for audit (defaults to admin). */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  actor?: string;
}
