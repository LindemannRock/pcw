/** @copyright Copyright (c) 2026 LindemannRock */
export class CraftQualityGateError extends Error {
  constructor(code = 'craft-quality-gate.invalid') { super(code); this.name = 'CraftQualityGateError'; this.code = code; }
}
export function fail(code) { throw new CraftQualityGateError(code); }
