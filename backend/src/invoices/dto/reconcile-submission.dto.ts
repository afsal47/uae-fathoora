import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

/** Optional audit metadata for Admin reconcile of SUBMISSION_UNKNOWN. */
export class ReconcileSubmissionDto {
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
