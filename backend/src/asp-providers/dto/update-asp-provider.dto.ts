import { ApiPropertyOptional, PartialType, OmitType } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { CreateAspProviderDto } from './create-asp-provider.dto';

export class UpdateAspProviderDto extends PartialType(
  OmitType(CreateAspProviderDto, ['adapterMode'] as const),
) {
  @ApiPropertyOptional({ enum: ['CUSTOM'] })
  @IsOptional()
  @IsIn(['CUSTOM'])
  adapterMode?: 'CUSTOM';
}
