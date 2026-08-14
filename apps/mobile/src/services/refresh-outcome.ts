export type RefreshOutcome = { kind: 'refreshed' } | { kind: 'failed'; error: unknown };

export function requireSuccessfulRefresh(outcome: RefreshOutcome): boolean {
  if (outcome.kind === 'refreshed') return true;
  throw outcome.error;
}
