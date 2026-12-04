import {
  PintAeInvoice,
  PintAeLine,
  PintAeParty,
  PintAeAllowanceCharge,
} from './pint-ae-payload.builder';
import {
  buildProfileExecutionId,
  getPeppolProfileIds,
  isCreditNoteDocument,
  omitsTaxPercent,
  resolveDocumentTypeCode,
} from '../invoices/document-type.constants';

const VAT_CATEGORY_CODES: Record<string, string> = {
  S: 'S',
  Z: 'Z',
  E: 'E',
  AE: 'AE',
  O: 'O',
  K: 'K',
  G: 'G',
  L: 'L',
  M: 'M',
  STANDARD: 'S',
  'ZERO-RATED': 'Z',
  ZERO_RATED: 'Z',
  EXEMPT: 'E',
  REVERSE_CHARGE: 'AE',
  OUT_OF_SCOPE: 'O',
};

function esc(str: string | undefined | null): string {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function amt(value: number): string {
  return value.toFixed(2);
}

function vatCat(category: string): string {
  return VAT_CATEGORY_CODES[category.toUpperCase().trim()] ?? 'S';
}

function opt(condition: unknown, xml: string): string {
  return condition ? xml : '';
}

function countryCode(code: string | undefined | null): string {
  return esc(code?.trim().toUpperCase());
}

function legalRegistrationId(party: PintAeParty): string {
  const lr = party.legalRegistration;
  if (!lr) return '';

  const type = (
    lr.registrationType ||
    (lr.tradeLicense ? 'TL' : '') ||
    (lr.emiratesId ? 'EID' : '') ||
    (lr.passport ? 'PAS' : '') ||
    (lr.commercialRegistration ? 'CD' : '')
  ).toUpperCase();

  const idByType =
    type === 'TL'
      ? lr.tradeLicense
      : type === 'EID'
        ? lr.emiratesId
        : type === 'PAS'
          ? lr.passport
          : type === 'CD'
            ? lr.commercialRegistration
            : undefined;

  const id =
    idByType ||
    lr.tradeLicense ||
    lr.emiratesId ||
    lr.passport ||
    lr.commercialRegistration;
  if (!id) return '';

  const schemeAttr = type ? ` schemeAgencyID="${esc(type)}"` : '';
  const agencyAttr = lr.schemeAgencyName
    ? ` schemeAgencyName="${esc(lr.schemeAgencyName)}"`
    : '';
  return `<cbc:CompanyID${schemeAttr}${agencyAttr}>${esc(id)}</cbc:CompanyID>`;
}

function buildPartyXml(tag: string, party: PintAeParty): string {
  const epId = party.endpointId;
  const epScheme = party.endpointScheme;
  const ct = party.contact;
  const partyLegalEntityCompanyId = legalRegistrationId(party);

  const contactXml = ct
    ? `
      <cac:Contact>
        ${opt(ct.name, `<cbc:Name>${esc(ct.name)}</cbc:Name>`)}
        ${opt(ct.phone, `<cbc:Telephone>${esc(ct.phone)}</cbc:Telephone>`)}
        ${opt(ct.email, `<cbc:ElectronicMail>${esc(ct.email)}</cbc:ElectronicMail>`)}
      </cac:Contact>`
    : '';

  const endpointXml = epId
    ? `<cbc:EndpointID${epScheme ? ` schemeID="${esc(epScheme)}"` : ''}>${esc(epId)}</cbc:EndpointID>`
    : '';

  return `
    <cac:${tag}>
      ${endpointXml}
      ${opt(
        party.trn,
        `<cac:PartyIdentification>
        <cbc:ID>${esc(party.trn)}</cbc:ID>
      </cac:PartyIdentification>`,
      )}
      <cac:PartyName>
        <cbc:Name>${esc(party.name)}</cbc:Name>
      </cac:PartyName>
      <cac:PostalAddress>
        ${opt(party.address.line1, `<cbc:StreetName>${esc(party.address.line1)}</cbc:StreetName>`)}
        ${opt(party.address.line2, `<cbc:AdditionalStreetName>${esc(party.address.line2)}</cbc:AdditionalStreetName>`)}
        ${opt(party.address.city, `<cbc:CityName>${esc(party.address.city)}</cbc:CityName>`)}
        ${opt(party.address.postalCode, `<cbc:PostalZone>${esc(party.address.postalCode)}</cbc:PostalZone>`)}
        ${opt(party.address.state, `<cbc:CountrySubentity>${esc(party.address.state)}</cbc:CountrySubentity>`)}
        ${opt(party.address.line3, `<cac:AddressLine><cbc:Line>${esc(party.address.line3)}</cbc:Line></cac:AddressLine>`)}
        <cac:Country>
          <cbc:IdentificationCode>${countryCode(party.address.countryCode)}</cbc:IdentificationCode>
        </cac:Country>
      </cac:PostalAddress>
      ${opt(
        party.trn,
        `<cac:PartyTaxScheme>
        <cbc:CompanyID>${esc(party.trn)}</cbc:CompanyID>
        <cac:TaxScheme>
          <cbc:ID>VAT</cbc:ID>
        </cac:TaxScheme>
      </cac:PartyTaxScheme>`,
      )}
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>${esc(party.name)}</cbc:RegistrationName>
        ${partyLegalEntityCompanyId}
      </cac:PartyLegalEntity>
      ${contactXml}
    </cac:${tag}>`;
}

function buildAllowanceChargesXml(
  charges: PintAeAllowanceCharge[] | undefined,
  currencyCode: string,
): string {
  if (!charges?.length) return '';
  return charges
    .map(
      (ac) => `
  <cac:AllowanceCharge>
    <cbc:ChargeIndicator>${ac.chargeIndicator}</cbc:ChargeIndicator>
    ${opt(ac.reasonCode, `<cbc:AllowanceChargeReasonCode>${esc(ac.reasonCode)}</cbc:AllowanceChargeReasonCode>`)}
    ${opt(ac.reason, `<cbc:AllowanceChargeReason>${esc(ac.reason)}</cbc:AllowanceChargeReason>`)}
    <cbc:Amount currencyID="${currencyCode}">${amt(ac.amount)}</cbc:Amount>
    ${
      ac.vatCategory
        ? `<cac:TaxCategory>
      <cbc:ID>${vatCat(ac.vatCategory)}</cbc:ID>
      ${ac.vatRate !== undefined ? `<cbc:Percent>${amt(ac.vatRate)}</cbc:Percent>` : ''}
      <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
    </cac:TaxCategory>`
        : ''
    }
  </cac:AllowanceCharge>`,
    )
    .join('');
}

function buildPaymentMeansXml(invoice: PintAeInvoice): string {
  const pm = invoice.paymentMeans;
  if (!pm) return '';
  const codeName = pm.name ? ` name="${esc(pm.name)}"` : '';
  return `
  <cac:PaymentMeans>
    <cbc:PaymentMeansCode${codeName}>${esc(pm.code)}</cbc:PaymentMeansCode>
    ${opt(pm.note, `<cbc:InstructionNote>${esc(pm.note)}</cbc:InstructionNote>`)}
    ${pm.cardNumber ? `<cac:CardAccount><cbc:PrimaryAccountNumberID>${esc(pm.cardNumber)}</cbc:PrimaryAccountNumberID><cbc:NetworkID>NA</cbc:NetworkID></cac:CardAccount>` : ''}
    ${
      pm.accountNumber
        ? `<cac:PayeeFinancialAccount>
      <cbc:ID>${esc(pm.accountNumber)}</cbc:ID>
      ${opt(pm.bankName, `<cbc:Name>${esc(pm.bankName)}</cbc:Name>`)}
      ${pm.bic ? `<cac:FinancialInstitutionBranch><cbc:ID>${esc(pm.bic)}</cbc:ID></cac:FinancialInstitutionBranch>` : ''}
    </cac:PayeeFinancialAccount>`
        : ''
    }
  </cac:PaymentMeans>`;
}

function buildDeliveryXml(invoice: PintAeInvoice): string {
  const d = invoice.delivery;
  if (!d) return '';
  return `
  <cac:Delivery>
    ${opt(d.actualDeliveryDate, `<cbc:ActualDeliveryDate>${esc(d.actualDeliveryDate)}</cbc:ActualDeliveryDate>`)}
    ${
      d.address
        ? `<cac:DeliveryLocation>
      <cac:Address>
        ${opt(d.address.line1, `<cbc:StreetName>${esc(d.address.line1)}</cbc:StreetName>`)}
        ${opt(d.address.city, `<cbc:CityName>${esc(d.address.city)}</cbc:CityName>`)}
        ${opt(d.address.postalCode, `<cbc:PostalZone>${esc(d.address.postalCode)}</cbc:PostalZone>`)}
        ${d.address.countryCode ? `<cac:Country><cbc:IdentificationCode>${countryCode(d.address.countryCode)}</cbc:IdentificationCode></cac:Country>` : ''}
      </cac:Address>
    </cac:DeliveryLocation>`
        : ''
    }
    ${d.partyName ? `<cac:DeliveryParty><cac:PartyName><cbc:Name>${esc(d.partyName)}</cbc:Name></cac:PartyName></cac:DeliveryParty>` : ''}
  </cac:Delivery>`;
}

function buildInvoicePeriodXml(period: PintAeInvoice['invoicePeriod']): string {
  if (!period) return '';
  return `
  <cac:InvoicePeriod>
    ${opt(period.startDate, `<cbc:StartDate>${esc(period.startDate)}</cbc:StartDate>`)}
    ${opt(period.endDate, `<cbc:EndDate>${esc(period.endDate)}</cbc:EndDate>`)}
    ${opt(period.descriptionCode, `<cbc:DescriptionCode>${esc(period.descriptionCode)}</cbc:DescriptionCode>`)}
  </cac:InvoicePeriod>`;
}

function taxPercentXml(category: string, rate: number): string {
  if (omitsTaxPercent(category)) {
    return '';
  }
  const c = vatCat(category);
  // AE reverse charge shows statutory 5% even when charged tax amount is 0
  const pct = c === 'AE' && rate === 0 ? 5 : rate;
  return `<cbc:Percent>${amt(pct)}</cbc:Percent>`;
}

function isZeroRated(category: string): boolean {
  return vatCat(category) === 'Z';
}

/** AED net (BTAE-10) and AED VAT (BTAE-08) for the single invoice line. */
function aedLineAmounts(
  invoice: PintAeInvoice,
  line: PintAeLine,
): { net?: number; vat?: number } {
  const vat = isZeroRated(line.vatCategory) ? 0 : undefined;
  if (invoice.lines.length === 1 && invoice.invoiceAmountAed !== undefined) {
    return {
      net: invoice.invoiceAmountAed,
      vat: vat === 0 ? 0 : invoice.vatAmountAed,
    };
  }
  if (invoice.currencyCode === 'AED') {
    return {
      net: line.netAmount,
      vat: vat === 0 ? 0 : line.taxAmount,
    };
  }
  return { net: undefined, vat: vat };
}

function aedInvoiceAmounts(invoice: PintAeInvoice): {
  net?: number;
  vat?: number;
} {
  const line = invoice.lines[0];
  if (!line) return {};
  return aedLineAmounts(invoice, line);
}

function buildTaxTotalXml(invoice: PintAeInvoice): string {
  const breakdownXml = invoice.totals.taxBreakdown
    .map(
      (tb) => `
      <cac:TaxSubtotal>
        <cbc:TaxableAmount currencyID="${invoice.currencyCode}">${amt(tb.taxableAmount)}</cbc:TaxableAmount>
        <cbc:TaxAmount currencyID="${invoice.currencyCode}">${amt(tb.taxAmount)}</cbc:TaxAmount>
        <cac:TaxCategory>
          <cbc:ID>${vatCat(tb.category)}</cbc:ID>
          ${taxPercentXml(tb.category, tb.rate)}
          ${opt(tb.exemptionReasonCode, `<cbc:TaxExemptionReasonCode>${esc(tb.exemptionReasonCode)}</cbc:TaxExemptionReasonCode>`)}
          ${opt(tb.exemptionReason, `<cbc:TaxExemptionReason>${esc(tb.exemptionReason)}</cbc:TaxExemptionReason>`)}
          <cac:TaxScheme>
            <cbc:ID>VAT</cbc:ID>
          </cac:TaxScheme>
        </cac:TaxCategory>
      </cac:TaxSubtotal>`,
    )
    .join('');

  const documentTaxTotal = `
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="${invoice.currencyCode}">${amt(invoice.totals.taxAmount)}</cbc:TaxAmount>
    ${breakdownXml}
  </cac:TaxTotal>`;

  // IBT-111 is a second tax total in AED. When the invoice currency is already AED,
  // the document tax total above is that amount and keeps the same sign.
  if (invoice.currencyCode === 'AED') {
    return documentTaxTotal;
  }

  const vatAed = aedInvoiceAmounts(invoice).vat;
  if (vatAed === undefined) {
    return documentTaxTotal;
  }

  return `${documentTaxTotal}
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="AED">${amt(vatAed)}</cbc:TaxAmount>
  </cac:TaxTotal>`;
}

function buildInvoiceLinesXml(
  invoice: PintAeInvoice,
  isCreditNote: boolean,
): string {
  const lineTag = isCreditNote ? 'CreditNoteLine' : 'InvoiceLine';
  const qtyTag = isCreditNote ? 'CreditedQuantity' : 'InvoicedQuantity';

  return invoice.lines
    .map((line) => {
      const lineAllowances = buildAllowanceChargesXml(
        line.allowanceCharges?.map((ac) => ({
          ...ac,
          vatCategory: undefined,
          vatRate: undefined,
        })),
        invoice.currencyCode,
      );

      const linePeriod = line.invoicePeriod
        ? `<cac:InvoicePeriod>
            ${opt(line.invoicePeriod.startDate, `<cbc:StartDate>${esc(line.invoicePeriod.startDate)}</cbc:StartDate>`)}
            ${opt(line.invoicePeriod.endDate, `<cbc:EndDate>${esc(line.invoicePeriod.endDate)}</cbc:EndDate>`)}
          </cac:InvoicePeriod>`
        : '';

      const aed = aedLineAmounts(invoice, line);
      const itemPriceExtension =
        aed.net === undefined
          ? ''
          : `
    <cac:ItemPriceExtension>
      <cbc:Amount currencyID="AED">${amt(aed.net)}</cbc:Amount>
      ${
        aed.vat === undefined
          ? ''
          : `<cac:TaxTotal>
        <cbc:TaxAmount currencyID="AED">${amt(aed.vat)}</cbc:TaxAmount>
      </cac:TaxTotal>`
      }
    </cac:ItemPriceExtension>`;

      const commodityClassification =
        line.rcmNatureCode || line.classificationId
          ? `<cac:CommodityClassification>
        ${opt(line.rcmNatureCode, `<cbc:NatureCode>${esc(line.rcmNatureCode)}</cbc:NatureCode>`)}
        ${line.classificationId ? `<cbc:ItemClassificationCode listID="${esc(line.classificationScheme ?? 'SRV')}">${esc(line.classificationId)}</cbc:ItemClassificationCode>` : ''}
      </cac:CommodityClassification>`
          : '';

      // UBL InvoiceLine order: ID → qty → LineExtension → AccountingCost →
      // InvoicePeriod → OrderLineReference → AllowanceCharge → TaxTotal → Item → Price → ItemPriceExtension
      return `
  <cac:${lineTag}>
    <cbc:ID>${line.lineNumber}</cbc:ID>
    <cbc:${qtyTag} unitCode="${esc(line.unitCode)}">${line.quantity}</cbc:${qtyTag}>
    <cbc:LineExtensionAmount currencyID="${invoice.currencyCode}">${amt(line.netAmount)}</cbc:LineExtensionAmount>
    ${opt(line.accountingCost, `<cbc:AccountingCost>${esc(line.accountingCost)}</cbc:AccountingCost>`)}
    ${linePeriod}
    ${opt(line.orderLineReferenceId, `<cac:OrderLineReference><cbc:LineID>${esc(line.orderLineReferenceId)}</cbc:LineID></cac:OrderLineReference>`)}
    ${lineAllowances}
    <cac:TaxTotal>
      <cbc:TaxAmount currencyID="${invoice.currencyCode}">${amt(line.taxAmount)}</cbc:TaxAmount>
    </cac:TaxTotal>
    <cac:Item>
      <cbc:Description>${esc(line.itemDescription ?? line.description)}</cbc:Description>
      <cbc:Name>${esc(line.description)}</cbc:Name>
      ${commodityClassification}
      <cac:ClassifiedTaxCategory>
        <cbc:ID>${vatCat(line.vatCategory)}</cbc:ID>
        ${taxPercentXml(line.vatCategory, line.vatRate)}
        ${opt(line.vatExemptionReasonCode, `<cbc:TaxExemptionReasonCode>${esc(line.vatExemptionReasonCode)}</cbc:TaxExemptionReasonCode>`)}
        ${opt(line.vatExemptionReason, `<cbc:TaxExemptionReason>${esc(line.vatExemptionReason)}</cbc:TaxExemptionReason>`)}
        <cac:TaxScheme>
          <cbc:ID>VAT</cbc:ID>
        </cac:TaxScheme>
      </cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="${invoice.currencyCode}">${amt(line.unitPrice)}</cbc:PriceAmount>
      <cbc:BaseQuantity unitCode="${esc(line.unitCode)}">1</cbc:BaseQuantity>
      <cac:AllowanceCharge>
        <cbc:ChargeIndicator>false</cbc:ChargeIndicator>
        <cbc:Amount currencyID="${invoice.currencyCode}">0.00</cbc:Amount>
        <cbc:BaseAmount currencyID="${invoice.currencyCode}">${amt(line.unitPrice)}</cbc:BaseAmount>
      </cac:AllowanceCharge>
    </cac:Price>
    ${itemPriceExtension}
  </cac:${lineTag}>`;
    })
    .join('');
}

function buildTransactionFlagsXml(
  flags: PintAeInvoice['transactionFlags'],
): string {
  if (!flags) return '';
  const notes: string[] = [];
  if (flags.freeTradeZone) notes.push('FREE_TRADE_ZONE');
  if (flags.deemedSupply) notes.push('DEEMED_SUPPLY');
  if (flags.marginScheme) notes.push('MARGIN_SCHEME');
  if (flags.summaryInvoice) notes.push('SUMMARY_INVOICE');
  if (flags.continuousSupply) notes.push('CONTINUOUS_SUPPLY');
  if (flags.disclosedAgentBilling) notes.push('DISCLOSED_AGENT_BILLING');
  if (flags.supplyThroughEcommerce) notes.push('SUPPLY_THROUGH_ECOMMERCE');
  if (flags.export || flags.exportOutsideGcc) notes.push('EXPORT');
  if (flags.intraGcc) notes.push('INTRA_GCC');
  return notes.map((n) => `<cbc:Note>${n}</cbc:Note>`).join('\n  ');
}

function buildPrincipalPartyXml(principalTrn?: string): string {
  if (!principalTrn) return '';
  return `
  <cac:SellerSupplierParty>
    <cac:Party>
      <cac:PartyIdentification>
        <cbc:ID>${esc(principalTrn)}</cbc:ID>
      </cac:PartyIdentification>
    </cac:Party>
  </cac:SellerSupplierParty>`;
}

/** AED total reference — UBL position: before AccountingSupplierParty. */
function buildAedTotalDocumentReferenceXml(invoice: PintAeInvoice): string {
  const aed = aedInvoiceAmounts(invoice);
  if (aed.net === undefined || aed.vat === undefined) return '';
  return `
  <cac:AdditionalDocumentReference>
    <cbc:ID>AED</cbc:ID>
    <cbc:DocumentTypeCode>aedtotal-incl-vat</cbc:DocumentTypeCode>
    <cbc:DocumentDescription>${amt(aed.net + aed.vat)}</cbc:DocumentDescription>
  </cac:AdditionalDocumentReference>`;
}

/** Tax FX rate — UBL position: after AllowanceCharge, before TaxTotal. */
function buildTaxExchangeRateXml(invoice: PintAeInvoice): string {
  if (invoice.currencyCode === 'AED' || invoice.exchangeRate === undefined) {
    return '';
  }
  return `
  <cac:TaxExchangeRate>
    <cbc:SourceCurrencyCode>${esc(invoice.currencyCode)}</cbc:SourceCurrencyCode>
    <cbc:TargetCurrencyCode>AED</cbc:TargetCurrencyCode>
    <cbc:CalculationRate>${invoice.exchangeRate}</cbc:CalculationRate>
  </cac:TaxExchangeRate>`;
}

function buildCreditNoteReasonXml(reasonCode?: string): string {
  if (!reasonCode) return '';
  return `
  <cac:DiscrepancyResponse>
    <cbc:ResponseCode>${esc(reasonCode)}</cbc:ResponseCode>
  </cac:DiscrepancyResponse>`;
}

/** IBR-055-AE: volume-discount credit notes (BTAE-03 = VD) must not carry IBG-03. */
function isVolumeDiscountCreditNote(reasonCode?: string): boolean {
  return reasonCode?.trim().toUpperCase() === 'VD';
}

function buildPrecedingInvoiceRefXml(invoice: PintAeInvoice): string {
  // ibr-055-ae: for reason VD, BillingReference must be absent.
  if (isVolumeDiscountCreditNote(invoice.creditNoteReasonCode)) {
    return '';
  }
  if (!invoice.precedingInvoiceRef?.id) {
    return '';
  }
  return `
  <cac:BillingReference>
    <cac:InvoiceDocumentReference>
      <cbc:ID>${esc(invoice.precedingInvoiceRef.id)}</cbc:ID>
      ${opt(invoice.precedingInvoiceRef.issueDate, `<cbc:IssueDate>${esc(invoice.precedingInvoiceRef.issueDate)}</cbc:IssueDate>`)}
    </cac:InvoiceDocumentReference>
  </cac:BillingReference>`;
}

export function buildPintAeXml(invoice: PintAeInvoice): string {
  const typeCode = resolveDocumentTypeCode(invoice.documentType);
  const isCreditNote = isCreditNoteDocument(invoice.documentType);
  const rootElement = isCreditNote ? 'CreditNote' : 'Invoice';
  const typeCodeTag = isCreditNote ? 'CreditNoteTypeCode' : 'InvoiceTypeCode';
  const { customizationId, profileId } = getPeppolProfileIds(
    invoice.documentType,
  );
  const profileExecutionId = buildProfileExecutionId(
    invoice.transactionFlags,
    invoice.profileExecutionId,
  );

  return `<?xml version="1.0" encoding="UTF-8"?>
<${rootElement}
  xmlns="urn:oasis:names:specification:ubl:schema:xsd:${rootElement}-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">

  <cbc:CustomizationID>${customizationId}</cbc:CustomizationID>
  <cbc:ProfileID>${profileId}</cbc:ProfileID>
  <cbc:ProfileExecutionID>${profileExecutionId}</cbc:ProfileExecutionID>

  <cbc:ID>${esc(invoice.invoiceNumber)}</cbc:ID>
  <cbc:UUID>${esc(invoice.uuid)}</cbc:UUID>
  <cbc:IssueDate>${esc(invoice.issueDate)}</cbc:IssueDate>
  ${isCreditNote ? opt(invoice.taxPointDate, `<cbc:TaxPointDate>${esc(invoice.taxPointDate)}</cbc:TaxPointDate>`) : ''}
  ${!isCreditNote ? opt(invoice.dueDate, `<cbc:DueDate>${esc(invoice.dueDate)}</cbc:DueDate>`) : ''}
  <cbc:${typeCodeTag}>${typeCode}</cbc:${typeCodeTag}>
  ${opt(invoice.notes, `<cbc:Note>${esc(invoice.notes)}</cbc:Note>`)}
  ${buildTransactionFlagsXml(invoice.transactionFlags)}
  ${!isCreditNote ? opt(invoice.taxPointDate, `<cbc:TaxPointDate>${esc(invoice.taxPointDate)}</cbc:TaxPointDate>`) : ''}
  <cbc:DocumentCurrencyCode>${esc(invoice.currencyCode)}</cbc:DocumentCurrencyCode>
  <cbc:TaxCurrencyCode>AED</cbc:TaxCurrencyCode>
  ${opt(invoice.accountingCost, `<cbc:AccountingCost>${esc(invoice.accountingCost)}</cbc:AccountingCost>`)}

  ${buildInvoicePeriodXml(invoice.invoicePeriod)}

  ${buildCreditNoteReasonXml(invoice.creditNoteReasonCode)}

  ${invoice.orderReference?.purchaseOrderId ? `<cac:OrderReference><cbc:ID>${esc(invoice.orderReference.purchaseOrderId)}</cbc:ID>${opt(invoice.orderReference.salesOrderId, `<cbc:SalesOrderID>${esc(invoice.orderReference.salesOrderId)}</cbc:SalesOrderID>`)}</cac:OrderReference>` : ''}

  ${buildPrecedingInvoiceRefXml(invoice)}

  ${opt(invoice.contractReference, `<cac:ContractDocumentReference><cbc:ID>${esc(invoice.contractReference)}</cbc:ID></cac:ContractDocumentReference>`)}

  ${buildAedTotalDocumentReferenceXml(invoice)}

  <cac:AccountingSupplierParty>
    ${buildPartyXml('Party', invoice.seller)}
  </cac:AccountingSupplierParty>

  <cac:AccountingCustomerParty>
    ${buildPartyXml('Party', invoice.buyer)}
  </cac:AccountingCustomerParty>

  ${buildPrincipalPartyXml(invoice.principalTrn)}

  ${buildDeliveryXml(invoice)}

  ${buildPaymentMeansXml(invoice)}

  ${invoice.paymentTerms?.note ? `<cac:PaymentTerms><cbc:Note>${esc(invoice.paymentTerms.note)}</cbc:Note></cac:PaymentTerms>` : ''}

  ${buildAllowanceChargesXml(invoice.allowanceCharges, invoice.currencyCode)}

  ${buildTaxExchangeRateXml(invoice)}

  ${buildTaxTotalXml(invoice)}

  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="${invoice.currencyCode}">${amt(invoice.totals.subtotalAmount)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="${invoice.currencyCode}">${amt(invoice.totals.subtotalAmount)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="${invoice.currencyCode}">${amt(invoice.totals.totalAmount)}</cbc:TaxInclusiveAmount>
    ${invoice.totals.allowanceTotalAmount !== undefined ? `<cbc:AllowanceTotalAmount currencyID="${invoice.currencyCode}">${amt(invoice.totals.allowanceTotalAmount)}</cbc:AllowanceTotalAmount>` : ''}
    ${invoice.totals.chargeTotalAmount !== undefined ? `<cbc:ChargeTotalAmount currencyID="${invoice.currencyCode}">${amt(invoice.totals.chargeTotalAmount)}</cbc:ChargeTotalAmount>` : ''}
    ${invoice.totals.prepaidAmount !== undefined ? `<cbc:PrepaidAmount currencyID="${invoice.currencyCode}">${amt(invoice.totals.prepaidAmount)}</cbc:PrepaidAmount>` : ''}
    <cbc:PayableAmount currencyID="${invoice.currencyCode}">${amt(invoice.totals.totalAmount)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>

  ${buildInvoiceLinesXml(invoice, isCreditNote)}

</${rootElement}>`;
}
