import {
  Controller,
  DefaultValuePipe,
  Get,
  Param,
  ParseIntPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiHeader,
  ApiOperation,
  ApiQuery,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { AdminAuthGuard } from '../auth/admin-auth.guard';
import { AdminCompaniesService } from './admin-companies.service';
import { AdminSubmissionsService } from './admin-submissions.service';

@ApiTags('Admin - Operations Portal')
@Controller('admin')
@UseGuards(AdminAuthGuard)
@ApiSecurity('admin-key')
@ApiHeader({
  name: 'x-admin-key',
  required: true,
  description: 'Admin API key',
})
export class AdminOpsController {
  constructor(
    private readonly companies: AdminCompaniesService,
    private readonly submissions: AdminSubmissionsService,
  ) {}

  @Get('companies/:tenantId')
  @ApiOperation({
    summary:
      'Company details aggregate (tenant, legal entities, integrations, ASP connections)',
  })
  getCompany(@Param('tenantId') tenantId: string) {
    return this.companies.getCompanyDetails(tenantId);
  }

  @Get('submissions')
  @ApiOperation({ summary: 'Paginated ASP submission attempt archive' })
  @ApiQuery({ name: 'tenantId', required: false })
  @ApiQuery({ name: 'status', required: false })
  @ApiQuery({ name: 'invoiceId', required: false })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  listSubmissions(
    @Query('tenantId') tenantId?: string,
    @Query('status') status?: string,
    @Query('invoiceId') invoiceId?: string,
    @Query('search') search?: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page?: number,
    @Query('pageSize', new DefaultValuePipe(25), ParseIntPipe)
    pageSize?: number,
  ) {
    const parsedInvoiceId =
      invoiceId != null && invoiceId !== ''
        ? Number.parseInt(invoiceId, 10)
        : undefined;
    return this.submissions.list({
      tenantId,
      status,
      invoiceId: Number.isFinite(parsedInvoiceId) ? parsedInvoiceId : undefined,
      search,
      page,
      pageSize,
    });
  }

  @Get('submissions/:id')
  @ApiOperation({
    summary: 'ASP submission attempt detail (includes XML/response)',
  })
  getSubmission(@Param('id') id: string) {
    return this.submissions.getOne(id);
  }
}
