export class ReleasePleaseAdapterError extends Error {
  constructor(code) {
    super(code);
    this.name = 'ReleasePleaseAdapterError';
    this.code = code;
  }
}
