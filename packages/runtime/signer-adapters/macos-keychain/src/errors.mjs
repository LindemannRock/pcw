/** @copyright Copyright (c) 2026 LindemannRock */
export class MacosKeychainSignerError extends Error {
  constructor(code) {
    super(code);
    this.name = 'MacosKeychainSignerError';
    this.code = code;
  }
}

export function asMacosKeychainSignerError(error, fallback = 'macos-keychain.input-invalid') {
  return error instanceof MacosKeychainSignerError ? error : new MacosKeychainSignerError(fallback);
}
