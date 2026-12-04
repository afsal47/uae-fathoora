import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import {
  ApiHeader,
  ApiOperation,
  ApiProduces,
  ApiQuery,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { AdminAuthGuard } from '../auth/admin-auth.guard';
import { AttachTrackingIdDto } from './dto/attach-tracking-id.dto';
import { ReconcileSubmissionDto } from './dto/reconcile-submission.dto';
import { InvoiceProcessingService } from './invoice-processing.service';
import { InvoicesService } from './invoices.service';

@ApiTags('Admin - Invoices')
@Controller('admin/invoices')
@UseGuards(AdminAuthGuard)
@ApiSecurity('admin-key')
@ApiHeader({
  name: 'x-admin-key',
  required: true,
  description: 'Admin API key',
})
@UsePipes(
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  }),
)
export class AdminInvoicesController {
  constructor(
    private readonly invoicesService: InvoicesService,
    private readonly invoiceProcessingService: InvoiceProcessingService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List all invoices (admin)' })
  @ApiQuery({ name: 'sourceDocumentId', required: false })
  findAll(@Query('sourceDocumentId') sourceDocumentId?: string) {
    return this.invoicesService.findAll(sourceDocumentId);
  }

  @Get(':id/xml')
  @ApiOperation({ summary: 'Get Peppol PINT-AE XML for an invoice (admin)' })
  @ApiProduces('application/xml')
  @Header('Content-Type', 'application/xml; charset=utf-8')
  getXml(@Param('id', ParseIntPipe) id: number) {
    return this.invoicesService.getXml(id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get invoice by numeric hub id (admin)' })
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.invoicesService.findOne(id);
  }

  @Get(':id/status')
  @ApiOperation({ summary: 'Get invoice status (admin)' })
  getStatus(@Param('id', ParseIntPipe) id: number) {
    return this.invoicesService.getStatus(id);
  }

  @Post(':id/sync-status')
  @ApiOperation({
    summary:
      'Poll the invoice tenant ASP for document status and update the hub',
  })
  syncStatus(@Param('id', ParseIntPipe) id: number) {
    return this.invoiceProcessingService.syncAspStatus(id);
  }

  @Post(':id/attach-tracking-id')
  @ApiOperation({
    summary:
      'Attach ASP trackingId from provider portal to SUBMISSION_UNKNOWN, then reconcile status (never resubmits)',
  })
  attachTrackingId(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AttachTrackingIdDto,
  ) {
    return this.invoiceProcessingService.attachTrackingIdAndReconcile(
      id,
      dto.trackingId,
      { actor: dto.actor, note: dto.note },
    );
  }

  @Post(':id/reconcile-submission')
  @ApiOperation({
    summary:
      'Reconcile SUBMISSION_UNKNOWN via ASP trackingId lookup (blocks blind resubmit)',
  })
  reconcileSubmission(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ReconcileSubmissionDto = {},
  ) {
    return this.invoiceProcessingService.reconcileAmbiguousSubmission(id, {
      actor: dto.actor,
      note: dto.note,
    });
  }
}
