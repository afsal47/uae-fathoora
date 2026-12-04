import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class AdminLoginDto {
  @ApiProperty({
    description: 'Hub ADMIN_API_KEY value (never stored in the browser)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  adminKey!: string;
}
