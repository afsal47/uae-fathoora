import { Injectable } from '@nestjs/common';
import { AspSubmissionContext, AspSubmissionError } from '../../asp.types';
import { buildPintAePayload } from '../../pint-ae-payload.builder';
import { buildPintAeXml } from '../../pint-ae-xml.builder';

@Injectable()
export class EvatraRequestMapper {
  buildSubmitBody(context: AspSubmissionContext): {
    requestBody: Record<string, unknown>;
    pintPayload: unknown;
    pintXml: string;
  } {
    const pintPayload = buildPintAePayload(context);
    const pintXml = buildPintAeXml(pintPayload);
    const apiKey = context.runtime.credentials.apiKey?.trim() ?? '';

    // Prefer AspConnection credential overrides, then tenant settings. No silent hardcodes.
    const invoiceType =
      context.runtime.credentials.invoiceType?.trim() ||
      (
        context.tenant as { aspInvoiceType?: string | null }
      ).aspInvoiceType?.trim() ||
      '';
    const businessType =
      context.runtime.credentials.businessType?.trim() ||
      (
        context.tenant as { aspBusinessType?: string | null }
      ).aspBusinessType?.trim() ||
      '';
    const invoiceSource =
      context.runtime.credentials.invoiceSource?.trim() ||
      (
        context.tenant as { aspInvoiceSource?: string | null }
      ).aspInvoiceSource?.trim() ||
      '';

    const missing: string[] = [];
    if (!invoiceType) missing.push('invoiceType');
    if (!businessType) missing.push('businessType');
    if (!invoiceSource) missing.push('invoiceSource');
    if (missing.length > 0) {
      throw new AspSubmissionError(
        `Evatra submit requires ${missing.join(', ')} from AspConnection credentials or tenant settings.`,
      );
    }

    return {
      requestBody: {
        apiKey,
        base64Document: Buffer.from(pintXml, 'utf8').toString('base64'),
        invoiceType,
        businessType,
        invoiceSource,
      },
      pintPayload,
      pintXml,
    };
  }
}
