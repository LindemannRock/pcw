export class CraftSinceError extends Error {
  constructor(code) {
    super(code);
    this.name = 'CraftSinceError';
    this.code = code;
  }
}
