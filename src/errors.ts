/** All errors exposed by this package carry a stable code. */
export class DwrError extends Error {
  constructor(
    message: string,
    readonly code: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = new.target.name;
  }
}
export class DwrProtocolError extends DwrError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, 'DWR_PROTOCOL', options);
  }
}
export class DwrRemoteError extends DwrError {
  constructor(readonly detail: unknown) {
    super('The remote DWR method returned an exception', 'DWR_REMOTE');
  }
}
export class DwrTransportError extends DwrError {
  constructor(
    message: string,
    readonly status: number | null,
    options?: ErrorOptions,
  ) {
    super(message, 'DWR_TRANSPORT', options);
  }
}

export class DwrConfigurationError extends DwrError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, 'DWR_CONFIGURATION', options);
  }
}
