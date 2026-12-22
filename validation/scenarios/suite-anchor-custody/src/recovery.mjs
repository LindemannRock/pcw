/** @copyright Copyright (c) 2026 LindemannRock */
export async function publishWithOneExactRecovery(request, publish) {
  const first = await publish(request);
  if (first.outcome !== 'pending') return first;
  return publish(request);
}
