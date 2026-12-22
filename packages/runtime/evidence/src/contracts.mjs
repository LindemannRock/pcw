/** @copyright Copyright (c) 2026 LindemannRock */
import {digestValue, validateAndNormalizePlan} from './plan.mjs';

export function validateEvidencePlan(plan) {
  return validateAndNormalizePlan(plan);
}

export function digestEvidencePlan(plan) {
  return digestValue(validateAndNormalizePlan(plan));
}
