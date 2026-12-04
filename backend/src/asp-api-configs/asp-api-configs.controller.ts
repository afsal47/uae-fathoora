import { Controller, Get, Param, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AdminAuthGuard } from '../auth/admin-auth.guard';
import { AspApiConfigsService } from './asp-api-configs.service';

/**
 * Read-only ASP endpoint settings (seeded / adapter-owned).
 * Admin does not configure request/response mappings here — add a new Nest adapter instead.
 */
@ApiTags('asp-api-configs')
@ApiSecurity('admin-key')
@UseGuards(AdminAuthGuard)
@Controller('asp-providers/:providerId/api-configs')
export class AspApiConfigsController {
  constructor(private readonly service: AspApiConfigsService) {}

  @Get()
  @ApiOperation({
    summary: 'List seeded ASP endpoint settings for an adapter (read-only)',
  })
  list(@Param('providerId') providerId: string) {
    return this.service.listForProvider(providerId);
  }
}
