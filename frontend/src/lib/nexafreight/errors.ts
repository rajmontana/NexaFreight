export class NexaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NexaError';
  }
}

export class NexaHttpError extends NexaError {
  readonly status: number;
  readonly detail: string;

  constructor(status: number, detail: string) {
    super(`NexaFreight API error ${status}: ${detail}`);
    this.name = 'NexaHttpError';
    this.status = status;
    this.detail = detail;
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }

  get isForbidden(): boolean {
    return this.status === 403;
  }

  get isNotFound(): boolean {
    return this.status === 404;
  }

  get isServerError(): boolean {
    return this.status >= 500;
  }
}

export class NexaNetworkError extends NexaError {
  readonly cause: unknown;

  constructor(cause: unknown) {
    const msg = cause instanceof Error ? cause.message : String(cause);
    super(`NexaFreight network error: ${msg}`);
    this.name = 'NexaNetworkError';
    this.cause = cause;
  }
}
