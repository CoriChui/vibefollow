/**
 * Shared error hierarchy for all Postmark API clients.
 *
 * PostmarkError is the base class; more specific subclasses are thrown by
 * individual clients so callers can catch exactly what they need.
 */

export class PostmarkError extends Error {
  constructor(
    message: string,
    public readonly statusCode?: number,
    public readonly postmarkCode?: number,
  ) {
    super(message);
    this.name = 'PostmarkError';
  }
}

/** Thrown when the request is authenticated but Postmark rejects it (4xx). */
export class PostmarkClientError extends PostmarkError {
  constructor(message: string, statusCode: number, postmarkCode?: number) {
    super(message, statusCode, postmarkCode);
    this.name = 'PostmarkClientError';
  }
}

/** Thrown when Postmark returns a 5xx response. */
export class PostmarkServerError extends PostmarkError {
  constructor(message: string, statusCode: number) {
    super(message, statusCode);
    this.name = 'PostmarkServerError';
  }
}

/** Thrown when the Postmark token is missing or invalid (401 / 422 code 10). */
export class PostmarkAuthError extends PostmarkError {
  constructor(message: string) {
    super(message, 401);
    this.name = 'PostmarkAuthError';
  }
}

/**
 * Thrown when a recipient's email address is inactive at Postmark (HTTP 422,
 * Postmark error code 406 — InactiveRecipient).
 *
 * The caller should suppress future sends to this address.
 */
export class PostmarkInactiveRecipientError extends PostmarkError {
  constructor(
    public readonly recipientEmail: string,
    message?: string,
  ) {
    super(message ?? `Postmark inactive recipient: ${recipientEmail}`, 422, 406);
    this.name = 'PostmarkInactiveRecipientError';
  }
}

/** Thrown when a network-level error occurs (DNS, TCP, timeout). */
export class PostmarkNetworkError extends PostmarkError {
  constructor(
    message: string,
    public readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'PostmarkNetworkError';
  }
}
