import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import {
  ApiHeader,
  ApiOperation,
  ApiQuery,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { Integration, Tenant } from '@prisma/client';
import { ApiKeyGuard } from '../../../auth/api-key.guard';
import {
  EvatraBulkDeleteDto,
  EvatraDeleteOneDto,
  EvatraTddActionDto,
} from './dto/evatra-asp.dto';
import { EvatraAspService } from './evatra-asp.service';

type AuthedRequest = {
  tenant: Tenant;
  integration: Integration;
};

@ApiTags('Evatra')
@Controller('evatra')
@UseGuards(ApiKeyGuard)
@ApiSecurity('api-key')
@ApiHeader({
  name: 'x-api-key',
  required: true,
  description: 'Integration API key',
})
@UsePipes(
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  }),
)
export class EvatraAspController {
  constructor(private readonly evatraAsp: EvatraAspService) {}

  @Get('invoices/:id/document-status')
  @ApiOperation({
    summary: 'Evatra: poll document status by tracking id',
    description:
      'Calls Evatra get-document-status-by-tracking (or legacy path). Uses ASP ids learned on the Hub invoice.',
  })
  documentStatus(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.evatraAsp.syncStatus(req.integration.id, id);
  }

  @Get('invoices/:id/tdd')
  @ApiOperation({
    summary: 'Evatra: get Peppol TDD detail',
    description: 'Calls GET /peppol/get-tdd for the invoice ASP ids.',
  })
  getTdd(@Req() req: AuthedRequest, @Param('id', ParseIntPipe) id: number) {
    return this.evatraAsp.getTdd(req.integration.id, id);
  }

  @Get('invoices/:id/mls')
  @ApiOperation({
    summary: 'Evatra: invoice MLS list (accept/reject reasons)',
    description: 'Calls GET /peppol/invoice-mls-list.',
  })
  getInvoiceMls(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.evatraAsp.getInvoiceMls(req.integration.id, id);
  }

  @Get('invoices/:id/tdd-mls')
  @ApiOperation({
    summary: 'Evatra: TDD MLS list',
    description:
      'Calls GET /peppol/tdd-mls-list. Pass tddId or Hub will resolve it via get-tdd first.',
  })
  @ApiQuery({ name: 'tddId', required: false })
  getTddMls(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Query('tddId') tddId?: string,
  ) {
    return this.evatraAsp.getTddMls(req.integration.id, id, tddId);
  }

  @Get('invoices/:id/invalid-documents')
  @ApiOperation({
    summary: 'Evatra: list invalid Peppol documents for company',
    description:
      'Calls GET /peppol/invalid-documents using companyId from the Hub invoice.',
  })
  @ApiQuery({ name: 'pageNumber', required: false, type: Number })
  @ApiQuery({ name: 'pageSize', required: false, type: Number })
  getInvalidDocuments(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Query('pageNumber') pageNumber?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.evatraAsp.getInvalidDocuments(
      req.integration.id,
      id,
      pageNumber !== undefined && pageNumber !== ''
        ? Number(pageNumber)
        : undefined,
      pageSize !== undefined && pageSize !== '' ? Number(pageSize) : undefined,
    );
  }

  @Post('invoices/:id/delete')
  @ApiOperation({
    summary: 'Evatra: delete one unsent ERP invoice',
    description: 'Calls DELETE /invoice/erp/{documentId}.',
  })
  deleteOne(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: EvatraDeleteOneDto,
  ) {
    return this.evatraAsp.deleteInvoice(
      req.integration.id,
      id,
      body?.documentId,
    );
  }

  @Post('invoices/:id/delete-bulk')
  @ApiOperation({
    summary: 'Evatra: bulk delete unsent ERP invoices',
    description: 'Calls POST /invoice/erp/delete (max 100 ids).',
  })
  deleteBulk(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: EvatraBulkDeleteDto,
  ) {
    return this.evatraAsp.deleteInvoices(
      req.integration.id,
      id,
      body.documentIds ?? [],
    );
  }

  @Post('invoices/:id/tdd/retry')
  @ApiOperation({
    summary: 'Evatra: retry failed Peppol TDD',
    description: 'Calls POST /peppol/tdd/retry-failed.',
  })
  retryTdd(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: EvatraTddActionDto,
  ) {
    return this.evatraAsp.retryTdd(
      req.integration.id,
      id,
      body?.invalidInvoiceId,
    );
  }

  @Post('invoices/:id/tdd/withdraw')
  @ApiOperation({
    summary: 'Evatra: withdraw failed Peppol TDD',
    description: 'Calls POST /peppol/tdd/withdraw.',
  })
  withdrawTdd(
    @Req() req: AuthedRequest,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: EvatraTddActionDto,
  ) {
    return this.evatraAsp.withdrawTdd(
      req.integration.id,
      id,
      body?.invalidInvoiceId,
    );
  }
}
