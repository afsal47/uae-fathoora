import { AspSubmissionError } from './asp.types';
import { AspTransportError } from './asp-transport.error';
import {
  classifySubmissionFailure,
  SUBMISSION_OUTCOME,
} from './submission-outcome';

describe('classifySubmissionFailure', () => {
  it('marks ambiguous timeout after submit as AMBIGUOUS_TIMEOUT', () => {
    const result = classifySubmissionFailure(
      new AspTransportError('timed out', 'TIMEOUT', true),
    );
    expect(result.outcome).toBe(SUBMISSION_OUTCOME.AMBIGUOUS_TIMEOUT);
    expect(result.ambiguous).toBe(true);
  });

  it('marks login timeout as non-ambiguous provider unavailability', () => {
    const result = classifySubmissionFailure(
      new AspTransportError('login timed out', 'TIMEOUT', false),
    );
    expect(result.outcome).toBe(SUBMISSION_OUTCOME.PROVIDER_UNAVAILABLE);
    expect(result.ambiguous).toBe(false);
  });

  it('classifies HTTP 401 as AUTH_FAILURE', () => {
    const result = classifySubmissionFailure(
      new AspSubmissionError('EVATRA returned HTTP 401 from https://asp/submit'),
    );
    expect(result.outcome).toBe(SUBMISSION_OUTCOME.AUTH_FAILURE);
    expect(result.ambiguous).toBe(false);
  });

  it('classifies HTTP 422 rejection as CONFIRMED_REJECTION', () => {
    const result = classifySubmissionFailure(
      new AspSubmissionError('EVATRA returned HTTP 422 from https://asp/submit', {
        rejectionReason: 'Invalid TRN',
      }),
    );
    expect(result.outcome).toBe(SUBMISSION_OUTCOME.CONFIRMED_REJECTION);
    expect(result.ambiguous).toBe(false);
  });

  it('classifies HTTP 503 as PROVIDER_UNAVAILABLE (confirmed response)', () => {
    const result = classifySubmissionFailure(
      new AspSubmissionError('EVATRA returned HTTP 503 from https://asp/submit'),
    );
    expect(result.outcome).toBe(SUBMISSION_OUTCOME.PROVIDER_UNAVAILABLE);
    expect(result.ambiguous).toBe(false);
  });

  it('classifies AbortError as ambiguous timeout', () => {
    const error = new Error('The operation was aborted');
    error.name = 'AbortError';
    const result = classifySubmissionFailure(error);
    expect(result.ambiguous).toBe(true);
    expect(result.outcome).toBe(SUBMISSION_OUTCOME.AMBIGUOUS_TIMEOUT);
  });
});
