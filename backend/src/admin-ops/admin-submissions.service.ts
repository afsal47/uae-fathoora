import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AdminSubmissionsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(params: {
    tenantId?: string;
    status?: string;
    invoiceId?: number;
    search?: string;
    page?: number;
    pageSize?: number;
  }) {
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(100, Math.max(1, params.pageSize ?? 25));
    const skip = (page - 1) * pageSize;

    const where: Prisma.InvoiceSubmissionWhereInput = {};
    if (params.status?.trim()) {
      where.status = params.status.trim();
    }
    if (params.invoiceId != null && !Number.isNaN(params.invoiceId)) {
      where.invoiceId = params.invoiceId;
    }
    if (params.tenantId?.trim() || params.search?.trim()) {
      where.invoice = {};
      if (params.tenantId?.trim()) {
        where.invoice.tenantId = params.tenantId.trim();
      }
      if (params.search?.trim()) {
        const q = params.search.trim();
        where.invoice.OR = [
          { invoiceNumber: { contains: q } },
          { sourceDocumentId: { contains: q } },
          { sellerName: { contains: q } },
          { buyerName: { contains: q } },
          { aspMessageId: { contains: q } },
        ];
      }
    }

    const [total, rows] = await this.prisma.$transaction([
      this.prisma.invoiceSubmission.count({ where }),
      this.prisma.invoiceSubmission.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip,
        take: pageSize,
        select: {
          id: true,
          invoiceId: true,
          attemptNo: true,
          status: true,
          aspApiConfigVersionId: true,
          aspConnectionVersionId: true,
          pintRulePackId: true,
          customizationId: true,
          profileId: true,
          pintAeRelease: true,
          errorMessage: true,
          createdAt: true,
          // Omit xml/payloadJson/aspResponse from list for size; detail endpoint includes them.
          invoice: {
            select: {
              id: true,
              tenantId: true,
              invoiceNumber: true,
              sourceDocumentId: true,
              documentType: true,
              status: true,
              sellerName: true,
              buyerName: true,
              totalAmount: true,
              currencyCode: true,
              aspMessageId: true,
              tenant: { select: { id: true, code: true, name: true } },
            },
          },
        },
      }),
    ]);

    return {
      page,
      pageSize,
      total,
      items: rows,
    };
  }

  async getOne(id: string) {
    const row = await this.prisma.invoiceSubmission.findUnique({
      where: { id },
      include: {
        invoice: {
          select: {
            id: true,
            tenantId: true,
            invoiceNumber: true,
            sourceDocumentId: true,
            documentType: true,
            status: true,
            sellerName: true,
            buyerName: true,
            totalAmount: true,
            currencyCode: true,
            aspMessageId: true,
            aspReferenceId: true,
            tenant: { select: { id: true, code: true, name: true } },
          },
        },
        pintRulePack: {
          select: {
            id: true,
            release: true,
            isActive: true,
          },
        },
      },
    });
    if (!row) {
      throw new NotFoundException(`Submission ${id} was not found.`);
    }
    return row;
  }
}
