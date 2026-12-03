import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';

export type AdminAuditWriteInput = {
  category: string;
  action: string;
  actor?: string;
  targetType?: string;
  targetId?: string;
  summary?: string;
  before?: unknown;
  after?: unknown;
};

@Injectable()
export class AdminAuditService {
  constructor(private readonly prisma: PrismaService) {}

  async write(input: AdminAuditWriteInput) {
    return this.prisma.adminAuditLog.create({
      data: {
        id: randomUUID(),
        category: input.category,
        action: input.action,
        actor: input.actor?.trim() || 'admin',
        targetType: input.targetType,
        targetId: input.targetId,
        summary: input.summary?.slice(0, 500),
        beforeJson: input.before == null ? null : JSON.stringify(input.before),
        afterJson: input.after == null ? null : JSON.stringify(input.after),
      },
    });
  }
}
