export class ReleaseVersionContractError extends Error {
  constructor(code) {
    super(code);
    this.name = 'ReleaseVersionContractError';
    this.code = code;
  }
}
