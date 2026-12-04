import { AspSubmissionError } from './asp.types';
import {
  AspTransportError,
  isAbortLikeError,
  isNetworkLikeError,
} from './asp-transport.error';

/** Classifies ASP submit failures for safe retry decisions. */
export const SUBMISSION_OUTCOME = {
  CONFIRMED_ACCEPTANCE: 'CONFIRMED_ACCEPTANCE',
  CONFIRMED_REJECTION: 'CONFIRMED_REJECTION',
  AUTH_FAILURE: 'AUTH_FAILURE',
  PROVIDER_UNAVAILABLE: 'PROVIDER_UNAVAILABLE',
  AMBIGUOUS_TIMEOUT: 'AMBIGUOUS_TIMEOUT',
  AMBIGUOUS_NETWORK: 'AMBIGUOUS_NETWORK',
  CONFIRMED_FAILURE: 'CONFIRMED_FAILURE',
} as const;

export type SubmissionOutcome =
  (typeof SUBMISSION_OUTCOME)[keyof typeof SUBMISSION_OUTCOME];

export type ClassifiedSubmissionFailure = {
  outcome: SubmissionOutcome;
  /** When true, Hub must not auto-resubmit (ASP may already have the invoice). */
  ambiguous: boolean;
  message: string;
  responseBody?: Record<string, unknown>;
  httpStatus?: number;
};

/**
 * Classify a submit-path error.
 * Auth/login failures are never ambiguous (ASP did not receive the invoice body).
 * Timeout/network after the submit HTTP call may be ambiguous.
 */
export function classifySubmissionFailure(
  error: unknown,
): ClassifiedSubmissionFailure {
  if (error instanceof AspTransportError) {
    if (!error.ambiguous) {
      return {
        outcome:
          error.code === 'TIMEOUT'
            ? SUBMISSION_OUTCOME.PROVIDER_UNAVAILABLE
            : SUBMISSION_OUTCOME.CONFIRMED_FAILURE,
        ambiguous: false,
        message: error.message,
      };
    }
    return {
      outcome:
        error.code === 'NETWORK'
          ? SUBMISSION_OUTCOME.AMBIGUOUS_NETWORK
          : SUBMISSION_OUTCOME.AMBIGUOUS_TIMEOUT,
      ambiguous: true,
      message: error.message,
    };
  }

  if (error instanceof AspSubmissionError) {
    const httpStatus = readHttpStatusFromMessage(error.message);
    const body = error.responseBody;
    const text = `${error.message} ${JSON.stringify(body ?? {})}`.toLowerCase();

    if (httpStatus === 401 || httpStatus === 403) {
      return {
        outcome: SUBMISSION_OUTCOME.AUTH_FAILURE,
        ambiguous: false,
        message: error.message,
        responseBody: body,
        httpStatus,
      };
    }

    if (httpStatus === 422 || Boolean(body?.rejectionReason)) {
      return {
        outcome: SUBMISSION_OUTCOME.CONFIRMED_REJECTION,
        ambiguous: false,
        message: error.message,
        responseBody: body,
        httpStatus,
      };
    }

    if (httpStatus === 502 || httpStatus === 503 || httpStatus === 504) {
      return {
        outcome: SUBMISSION_OUTCOME.PROVIDER_UNAVAILABLE,
        ambiguous: false,
        message: error.message,
        responseBody: body,
        httpStatus,
      };
    }

    if (text.includes('unauthorized') || text.includes('forbidden')) {
      return {
        outcome: SUBMISSION_OUTCOME.AUTH_FAILURE,
        ambiguous: false,
        message: error.message,
        responseBody: body,
        httpStatus,
      };
    }

    return {
      outcome: SUBMISSION_OUTCOME.CONFIRMED_FAILURE,
      ambiguous: false,
      message: error.message,
      responseBody: body,
      httpStatus,
    };
  }

  if (isAbortLikeError(error)) {
    return {
      outcome: SUBMISSION_OUTCOME.AMBIGUOUS_TIMEOUT,
      ambiguous: true,
      message:
        error instanceof Error ? error.message : 'ASP request timed out.',
    };
  }

  if (isNetworkLikeError(error)) {
    return {
      outcome: SUBMISSION_OUTCOME.AMBIGUOUS_NETWORK,
      ambiguous: true,
      message: error instanceof Error ? error.message : 'ASP network failure.',
    };
  }

  return {
    outcome: SUBMISSION_OUTCOME.CONFIRMED_FAILURE,
    ambiguous: false,
    message:
      error instanceof Error
        ? error.message
        : 'Unknown ASP submission failure.',
  };
}

function readHttpStatusFromMessage(message: string): number | undefined {
  const match = message.match(/HTTP\s+(\d{3})/i);
  if (!match) {
    return undefined;
  }
  const status = Number.parseInt(match[1], 10);
  return Number.isFinite(status) ? status : undefined;
}
