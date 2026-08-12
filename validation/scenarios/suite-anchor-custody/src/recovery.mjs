export async function publishWithOneExactRecovery(request, publish) {
  const first = await publish(request);
  if (first.outcome !== 'pending') return first;
  return publish(request);
}
