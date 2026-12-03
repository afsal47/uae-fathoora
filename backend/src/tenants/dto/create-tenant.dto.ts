import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class CreateTenantDto {
  @ApiProperty({ description: 'Unique tenant code' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  code!: string;

  @ApiProperty({ description: 'Registered company name' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name!: string;

  @ApiPropertyOptional({ description: 'Tax Registration Number' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  trn?: string;

  @ApiPropertyOptional({ description: 'Contact email' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  email?: string;

  @ApiPropertyOptional({
    description: 'Evatra ASP invoiceType (e.g. UAE_PINT)',
    example: 'UAE_PINT',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  aspInvoiceType?: string;

  @ApiPropertyOptional({
    description: 'Evatra ASP businessType (e.g. B2B, B2C)',
    example: 'B2B',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  aspBusinessType?: string;

  @ApiPropertyOptional({
    description: 'Evatra ASP invoiceSource (e.g. ERP)',
    example: 'ERP',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  aspInvoiceSource?: string;
}
