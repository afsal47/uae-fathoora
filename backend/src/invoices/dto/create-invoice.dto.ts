import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { DOCUMENT_TYPES, type DocumentType } from '../document-type.constants';

export { DOCUMENT_TYPES, type DocumentType };

export const VAT_CATEGORIES = [
  'S', // Standard rate
  'Z', // Zero-rated
  'E', // Exempt
  'AE', // Reverse charge
  'O', // Out of scope (services outside UAE VAT)
  'K', // Intra-GCC supply
  'G', // Export outside GCC
  'L', // Canary Islands
  'M', // Ceuta and Melilla
] as const;

export type VatCategory = (typeof VAT_CATEGORIES)[number];

// --- Sub-DTOs for pass-through FTA fields (not stored in Hub DB) ---

class PartyAddressDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  line1?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  line2?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  line3?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  state?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  postalCode?: string;

  @ApiPropertyOptional({ default: 'AE' })
  @IsOptional()
  @IsString()
  countryCode?: string;
}

export const LEGAL_REGISTRATION_TYPES = ['TL', 'EID', 'PAS', 'CD'] as const;
export type LegalRegistrationType = (typeof LEGAL_REGISTRATION_TYPES)[number];

class LegalRegistrationDto {
  @ApiPropertyOptional({
    enum: LEGAL_REGISTRATION_TYPES,
    description:
      'BTAE-15 / BTAE-16 — which ID registrationNumber is. TL=trade license, EID=Emirates ID, PAS=passport, CD=cabinet decision.',
    example: 'TL',
  })
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsIn(LEGAL_REGISTRATION_TYPES)
  registrationType?: LegalRegistrationType;

  @ApiPropertyOptional({
    description:
      'The registration ID for registrationType. For TL this is the trade license number; for EID the Emirates ID; for PAS the passport number; for CD the cabinet decision number.',
    example: '59849',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  registrationNumber?: string;

  @ApiPropertyOptional({
    description: 'Trade License number (BT-30, scheme TL)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  tradeLicense?: string;

  @ApiPropertyOptional({ description: 'Emirates ID (scheme EID)' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  emiratesId?: string;

  @ApiPropertyOptional({ description: 'Passport number (scheme PAS)' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  passport?: string;

  @ApiPropertyOptional({
    description: 'Commercial registration / Cabinet Decision (scheme CD)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  commercialRegistration?: string;

  @ApiPropertyOptional({
    description:
      'BTAE-12 — issuing authority name (e.g. Department of Economic Development). Required when registrationType is TL.',
    example: 'Department of Economic Development',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  schemeAgencyName?: string;
}

class ContactDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  phone?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  email?: string;
}

class PartyDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  trn?: string;

  @ApiPropertyOptional({
    description:
      'Peppol endpoint ID. Written only when IBMS sends it. The hub does not derive it from the TRN.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  endpointId?: string;

  @ApiPropertyOptional({
    description:
      'ISO 6523 ICD for the endpoint. Written only when IBMS sends it with endpointId.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  endpointScheme?: string;

  @ApiPropertyOptional({ type: PartyAddressDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PartyAddressDto)
  address?: PartyAddressDto;

  @ApiPropertyOptional({ type: LegalRegistrationDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => LegalRegistrationDto)
  legalRegistration?: LegalRegistrationDto;

  @ApiPropertyOptional({ type: ContactDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ContactDto)
  contact?: ContactDto;
}

class AllowanceChargeDto {
  @ApiProperty({ description: 'true = charge, false = allowance (discount)' })
  @Type(() => Boolean)
  chargeIndicator!: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(10)
  reasonCode?: string;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  amount!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  vatCategory?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  vatRate?: number;
}

class PaymentMeansDto {
  @ApiProperty({
    description:
      'UNCL 4461 code: 10=cash, 30=credit transfer, 42=bank account, 48=bank card, 49=direct debit, 57=standing agreement, 58=SEPA',
    example: '30',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(5)
  code!: string;

  @ApiPropertyOptional({
    description: 'IBG-16 / PaymentMeansCode @name (e.g. Credit transfer)',
    example: 'Credit transfer',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  note?: string;

  @ApiPropertyOptional({ description: 'Payment card last 4 digits' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  cardNumber?: string;

  @ApiPropertyOptional({ description: 'IBAN or bank account number' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  accountNumber?: string;

  @ApiPropertyOptional({ description: 'Bank name' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  bankName?: string;

  @ApiPropertyOptional({ description: 'BIC/SWIFT code' })
  @IsOptional()
  @IsString()
  @MaxLength(15)
  bic?: string;
}

class PaymentTermsDto {
  @ApiPropertyOptional({ example: 'Net 30 days' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

class DeliveryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  actualDeliveryDate?: string;

  @ApiPropertyOptional({ type: PartyAddressDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PartyAddressDto)
  address?: PartyAddressDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  partyName?: string;
}

class InvoicePeriodDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({
    description:
      'UNCL 2005 code for tax point date: 3=invoice date, 35=delivery date, 432=paid date',
  })
  @IsOptional()
  @IsString()
  @MaxLength(5)
  descriptionCode?: string;
}

class PrecedingInvoiceRefDto {
  @ApiProperty({
    description: 'Original invoice number being credited/debited',
  })
  @IsString()
  @IsNotEmpty()
  id!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  issueDate?: string;
}

class OrderReferenceDto {
  @ApiPropertyOptional({ description: 'Purchase order reference' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  purchaseOrderId?: string;

  @ApiPropertyOptional({ description: 'Sales order reference' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  salesOrderId?: string;
}

class LineAllowanceChargeDto {
  @ApiProperty()
  @Type(() => Boolean)
  chargeIndicator!: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  amount!: number;
}

class InvoiceLineDto {
  @ApiProperty({
    description:
      'Item name (BT-153). Also used as Description (IBT-154) when itemDescription is omitted.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  description!: string;

  @ApiPropertyOptional({
    description:
      'Item description (IBT-154). Defaults to description when omitted.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  itemDescription?: string;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  @Min(0.0001)
  quantity!: number;

  @ApiPropertyOptional({
    description: 'UN/ECE Rec 20 unit code',
    default: 'EA',
  })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  unitCode?: string;

  @ApiProperty({
    description:
      'Tax-inclusive unit price from the source system. Hub extracts net amount and VAT for PINT-AE.',
    example: 105,
  })
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  unitPrice!: number;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  vatRate!: number;

  @ApiProperty({
    example: 'S',
    enum: VAT_CATEGORIES,
    description:
      'Peppol VAT category. Hub also accepts aliases STANDARD, ZERO-RATED, EXEMPT, REVERSE_CHARGE, OUT_OF_SCOPE.',
  })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @IsNotEmpty()
  @IsIn(VAT_CATEGORIES)
  vatCategory!: string;

  @ApiPropertyOptional({
    description:
      'VAT exemption reason (required when vatCategory is E, O, AE, K, G)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  vatExemptionReason?: string;

  @ApiPropertyOptional({
    description: 'VAT exemption reason code (e.g. DL8.46.1)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  vatExemptionReasonCode?: string;

  @ApiPropertyOptional({
    description:
      'RCM nature of goods/services code (BTAE-09), e.g. DL8.48.8.2 — required when vatCategory is AE',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  rcmNatureCode?: string;

  @ApiPropertyOptional({
    description: 'Item classification code (e.g. commodity code)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  classificationId?: string;

  @ApiPropertyOptional({
    description: 'Scheme for classificationId (e.g. SRV for services)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  classificationScheme?: string;

  @ApiPropertyOptional({
    description: 'Buyer accounting reference for this line',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  accountingCost?: string;

  @ApiPropertyOptional({ description: 'Line-level order reference' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  orderLineReferenceId?: string;

  @ApiPropertyOptional({ type: InvoicePeriodDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => InvoicePeriodDto)
  invoicePeriod?: InvoicePeriodDto;

  @ApiPropertyOptional({ type: [LineAllowanceChargeDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => LineAllowanceChargeDto)
  allowanceCharges?: LineAllowanceChargeDto[];
}

class InvoiceReferenceDto {
  @ApiProperty({ example: 'POL-8891' })
  @IsString()
  @IsNotEmpty()
  policyNo!: string;
}

class TransactionFlagsDto {
  @ApiPropertyOptional({ description: 'Position 1 — Free trade zone' })
  @IsOptional()
  @Type(() => Boolean)
  freeTradeZone?: boolean;

  @ApiPropertyOptional({ description: 'Position 2 — Deemed supply' })
  @IsOptional()
  @Type(() => Boolean)
  deemedSupply?: boolean;

  @ApiPropertyOptional({ description: 'Position 3 — Profit margin scheme' })
  @IsOptional()
  @Type(() => Boolean)
  marginScheme?: boolean;

  @ApiPropertyOptional({ description: 'Position 4 — Summary invoice' })
  @IsOptional()
  @Type(() => Boolean)
  summaryInvoice?: boolean;

  @ApiPropertyOptional({ description: 'Position 5 — Continuous supply' })
  @IsOptional()
  @Type(() => Boolean)
  continuousSupply?: boolean;

  @ApiPropertyOptional({ description: 'Position 6 — Disclosed agent billing' })
  @IsOptional()
  @Type(() => Boolean)
  disclosedAgentBilling?: boolean;

  @ApiPropertyOptional({
    description: 'Position 7 — Supply through e-commerce',
  })
  @IsOptional()
  @Type(() => Boolean)
  supplyThroughEcommerce?: boolean;

  @ApiPropertyOptional({ description: 'Position 8 — Export' })
  @IsOptional()
  @Type(() => Boolean)
  export?: boolean;

  @ApiPropertyOptional({ description: 'Legacy alias for export (position 8)' })
  @IsOptional()
  @Type(() => Boolean)
  exportOutsideGcc?: boolean;

  @ApiPropertyOptional({
    description: 'Informational — Intra-GCC (not a ProfileExecutionID bit)',
  })
  @IsOptional()
  @Type(() => Boolean)
  intraGcc?: boolean;
}

export class CreateInvoiceDto {
  @ApiProperty({ description: 'Tenant code' })
  @IsString()
  @IsNotEmpty()
  tenantCode!: string;

  @ApiProperty({ description: 'Source system code' })
  @IsString()
  @IsNotEmpty()
  sourceSystem!: string;

  @ApiPropertyOptional({
    example: 'CM_DXB',
    description:
      'Legal entity code under the tenant. When omitted, Hub uses the integration’s linked legal entity, then the tenant default.',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  legalEntityCode?: string;

  @ApiProperty({ example: 'BROKING-COMM-100245' })
  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;

  @ApiProperty({ enum: DOCUMENT_TYPES })
  @IsEnum(DOCUMENT_TYPES)
  documentType!: DocumentType;

  @ApiPropertyOptional({
    example: '119',
    description:
      'Source-system document / DCNote number. Stored as sourceSystemDCNoteId. Hub ignores this for Peppol ID and auto-assigns invoiceNumber (inv-1, inv-2, …). Prefer sourceSystemDCNoteId.',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  invoiceNumber?: string;

  @ApiPropertyOptional({
    example: '119',
    description:
      'IBMS / source-system DCNote or document number. Prefer this over invoiceNumber. Hub stores it and generates Peppol invoiceNumber separately.',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  sourceSystemDCNoteId?: string;

  @ApiPropertyOptional({
    example: '119',
    description:
      'Alias for sourceSystemDCNoteId (legacy name). Prefer sourceSystemDCNoteId.',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  sourceSystemCreditNoteId?: string;

  @ApiProperty({ example: '100245' })
  @IsString()
  @IsNotEmpty()
  sourceDocumentId!: string;

  @ApiProperty()
  @IsDateString()
  issueDate!: string;

  @ApiPropertyOptional({
    description: 'Tax point date (defaults to issueDate)',
  })
  @IsOptional()
  @IsDateString()
  taxPointDate?: string;

  @ApiPropertyOptional({ description: 'Due date for payment' })
  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @ApiPropertyOptional({ default: 'AED' })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  @Matches(/^[A-Z]{3}$/)
  currencyCode?: string;

  @ApiPropertyOptional({
    description: 'Tax reporting currency (defaults to AED)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(3)
  @Matches(/^[A-Z]{3}$/)
  taxCurrencyCode?: string;

  @ApiPropertyOptional({ description: 'Buyer accounting reference' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  accountingCost?: string;

  @ApiPropertyOptional({ description: 'Contract or project reference' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  contractReference?: string;

  @ApiProperty({ type: PartyDto })
  @ValidateNested()
  @Type(() => PartyDto)
  seller!: PartyDto;

  @ApiProperty({ type: PartyDto })
  @ValidateNested()
  @Type(() => PartyDto)
  buyer!: PartyDto;

  @ApiProperty({ type: [InvoiceLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => InvoiceLineDto)
  lines!: InvoiceLineDto[];

  // --- Pass-through fields for XML (not stored in Hub DB) ---

  @ApiPropertyOptional({ type: PaymentMeansDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PaymentMeansDto)
  paymentMeans?: PaymentMeansDto;

  @ApiPropertyOptional({ type: PaymentTermsDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PaymentTermsDto)
  paymentTerms?: PaymentTermsDto;

  @ApiPropertyOptional({ type: DeliveryDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => DeliveryDto)
  delivery?: DeliveryDto;

  @ApiPropertyOptional({ type: InvoicePeriodDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => InvoicePeriodDto)
  invoicePeriod?: InvoicePeriodDto;

  @ApiPropertyOptional({
    type: PrecedingInvoiceRefDto,
    description:
      'Required for credit/debit notes — references the original invoice',
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PrecedingInvoiceRefDto)
  precedingInvoiceRef?: PrecedingInvoiceRefDto;

  @ApiPropertyOptional({
    description:
      'IBMS alias for the original invoice source-system number. Hub looks up that invoice and sets precedingInvoiceRef.id to its hub Peppol invoiceNumber (inv-N).',
    example: '119',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  againstDCNoteId?: string;

  @ApiPropertyOptional({
    description:
      'IBMS alias for againstDCNoteId — source-system id of the already-submitted hub invoice being credited/debited.',
    example: '119',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  againstCreditNoteId?: string;

  @ApiPropertyOptional({
    description:
      'Credit note reason code (BTAE-03 / ibr-001-ae). Allowed: DL8.61.1.A–E, VD. Required for credit note types (or use reasonCode).',
    example: 'DL8.61.1.A',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  creditNoteReasonCode?: string;

  @ApiPropertyOptional({
    description:
      'IBMS alias for credit note reason code (maps to creditNoteReasonCode / BTAE-03). Allowed: DL8.61.1.A–E, VD. Required for credit notes if creditNoteReasonCode is omitted.',
    example: 'DL8.61.1.A',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  reasonCode?: string;

  @ApiPropertyOptional({ type: OrderReferenceDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => OrderReferenceDto)
  orderReference?: OrderReferenceDto;

  @ApiPropertyOptional({
    type: [AllowanceChargeDto],
    description: 'Document-level allowances/charges',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AllowanceChargeDto)
  allowanceCharges?: AllowanceChargeDto[];

  @ApiPropertyOptional({
    type: TransactionFlagsDto,
    description:
      'UAE transaction type flags used to build ProfileExecutionID (BTAE-02)',
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => TransactionFlagsDto)
  transactionFlags?: TransactionFlagsDto;

  @ApiPropertyOptional({
    description:
      'Explicit 8-character ProfileExecutionID (0/1). Overrides transactionFlags when provided.',
    example: '00000100',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[01]{8}$/)
  profileExecutionId?: string;

  @ApiPropertyOptional({
    description:
      'PINT AE BTAE-07 document UUID (cbc:UUID). Generated and persisted by the Hub; do not invent a new value on retry.',
    example: '550e8400-e29b-41d4-a716-446655440000',
  })
  @IsOptional()
  @IsString()
  @Matches(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  )
  documentUuid?: string;

  @ApiPropertyOptional({
    description:
      'Principal taxpayer TRN (BTAE-14) — required when disclosed agent billing is used',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  principalTrn?: string;

  @ApiPropertyOptional({
    description:
      'UAE Central Bank exchange rate (invoice currency → AED). VatFxRateAED is the IBMS name for the same value.',
    example: 3.6725,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  exchangeRate?: number;

  @ApiPropertyOptional({
    description:
      'Exchange rate from the invoice currency to AED (BTAE-04). Same value as exchangeRate. 1 when currencyCode is AED.',
    example: 3.6725,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  VatFxRateAED?: number;

  @ApiPropertyOptional({
    description:
      'Invoice amount in AED excluding VAT. Not the gross total. The single line amount in AED (BTAE-10).',
    example: 3672.5,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  InvoiceAmountAED?: number;

  @ApiPropertyOptional({
    description:
      'Invoice VAT in AED (BTAE-08 / IBT-111). Already 0 when the line VAT category is Z.',
    example: 183.63,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  VATAmountAED?: number;

  @ApiPropertyOptional({
    description:
      'Unused for BTAE-20. The AED total with VAT is InvoiceAmountAED + VATAmountAED.',
    example: 3856.13,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  taxInclusiveAmountInAed?: number;

  @ApiPropertyOptional({ type: InvoiceReferenceDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => InvoiceReferenceDto)
  references?: InvoiceReferenceDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
