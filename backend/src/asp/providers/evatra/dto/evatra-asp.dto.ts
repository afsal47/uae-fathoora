import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsOptional,
  IsString,
} from 'class-validator';

export class EvatraBulkDeleteDto {
  @ApiProperty({
    type: [String],
    description: 'ASP document UUIDs to delete (max 100)',
    example: ['550e8400-e29b-41d4-a716-446655440000'],
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  documentIds!: string[];
}

export class EvatraTddActionDto {
  @ApiPropertyOptional({
    description:
      'Optional invalid-document id when retry/withdraw targets an invalid invoice record',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @IsOptional()
  @IsString()
  invalidInvoiceId?: string;
}

export class EvatraDeleteOneDto {
  @ApiPropertyOptional({
    description:
      'ASP document UUID. If omitted, Hub uses documentId/invoiceId stored on the invoice after status sync.',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @IsOptional()
  @IsString()
  documentId?: string;
}
