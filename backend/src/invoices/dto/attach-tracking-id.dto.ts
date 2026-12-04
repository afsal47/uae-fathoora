import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

/**
 * Admin recovery DTO: attach an ASP trackingId discovered outside the Hub
 * (e.g. EVATRA portal) to a SUBMISSION_UNKNOWN invoice, then reconcile.
 */
export class AttachTrackingIdDto {
  @ApiProperty({
    description:
      'ASP tracking / document id from the provider portal (e.g. EVATRA). Used for status lookup only — never triggers a new submit.',
    example: 'trk-INV-1001-abc',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  @Matches(/\S/, { message: 'trackingId must not be blank' })
  trackingId!: string;

  @ApiPropertyOptional({ description: 'Admin actor for audit trail' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  actor?: string;

  @ApiPropertyOptional({
    description: 'Optional operator note (stored on invoice event / audit)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
