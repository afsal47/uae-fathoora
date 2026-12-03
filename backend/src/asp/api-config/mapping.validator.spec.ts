import { BadRequestException } from '@nestjs/common';
import { validateMappingPayloads } from './mapping.validator';

describe('validateMappingPayloads', () => {
  it('accepts allowlisted request/response mappings', () => {
    const parsed = validateMappingPayloads({
      authType: 'API_KEY',
      httpMethod: 'POST',
      authConfigJson: JSON.stringify({ headerName: 'X-Api-Key' }),
      requestMappingJson: JSON.stringify({
        format: 'json',
        required: ['document'],
        body: [
          { path: 'document', from: 'pint.xmlBase64', op: 'copy' },
          { path: 'invoiceType', value: 'UAE_PINT', op: 'static' },
        ],
      }),
      responseMappingJson: JSON.stringify({
        aspReferenceId: { paths: ['trackingId', 'data.id'] },
        status: {
          path: 'status',
          map: { OK: 'SUBMITTED', REJECTED: 'REJECTED' },
          default: 'SUBMITTED',
        },
      }),
    });

    expect(parsed.authType).toBe('API_KEY');
    expect(parsed.requestMapping.body).toHaveLength(2);
    expect(parsed.responseMapping.aspReferenceId?.paths).toContain('trackingId');
  });

  it('rejects executable / SQL-like payloads', () => {
    expect(() =>
      validateMappingPayloads({
        requestMappingJson: JSON.stringify({
          body: [{ path: 'x', value: 'eval(1)', op: 'static' }],
        }),
      }),
    ).toThrow(BadRequestException);
  });

  it('rejects unknown transform ops', () => {
    expect(() =>
      validateMappingPayloads({
        requestMappingJson: JSON.stringify({
          body: [{ path: 'x', from: 'invoice.id', op: 'javascript' }],
        }),
      }),
    ).toThrow(BadRequestException);
  });

  it('rejects base64 op on already-encoded pint.xmlBase64', () => {
    expect(() =>
      validateMappingPayloads({
        requestMappingJson: JSON.stringify({
          body: [{ path: 'document', from: 'pint.xmlBase64', op: 'base64' }],
        }),
      }),
    ).toThrow(/already-encoded source/);
  });

  it('accepts base64 with pint.xml and copy with pint.xmlBase64', () => {
    const a = validateMappingPayloads({
      requestMappingJson: JSON.stringify({
        body: [{ path: 'document', from: 'pint.xml', op: 'base64' }],
      }),
    });
    expect(a.requestMapping.body?.[0]?.op).toBe('base64');

    const b = validateMappingPayloads({
      requestMappingJson: JSON.stringify({
        body: [{ path: 'document', from: 'pint.xmlBase64', op: 'copy' }],
      }),
    });
    expect(b.requestMapping.body?.[0]?.op).toBe('copy');
  });

  it('defaults statusHttpMethod to GET and accepts status mappings', () => {
    const parsed = validateMappingPayloads({
      authType: 'BEARER',
      statusRequestMappingJson: JSON.stringify({
        format: 'json',
        required: ['reference'],
        body: [{ path: 'reference', from: 'trackingId', op: 'copy' }],
        query: [{ name: 'id', from: 'status.trackingId', op: 'copy' }],
      }),
      statusHeaderMappingsJson: JSON.stringify([
        { name: 'X-Poll', value: '1', op: 'static' },
      ]),
    });
    expect(parsed.statusHttpMethod).toBe('GET');
    expect(parsed.statusRequestMapping.body).toHaveLength(1);
    expect(parsed.statusRequestMapping.query).toHaveLength(1);
    expect(parsed.statusHeaderMappings[0]?.name).toBe('X-Poll');
  });

  it('accepts DELETE as statusHttpMethod', () => {
    const parsed = validateMappingPayloads({ statusHttpMethod: 'DELETE' });
    expect(parsed.statusHttpMethod).toBe('DELETE');
  });
});
