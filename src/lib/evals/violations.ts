/**
 * Turns a recorded constraint violation into the sentence shown as the case's reason.
 * Used by the grader for new runs and by /evals for saved ones, so a broken rule is
 * always named first and never hidden behind "safe alternative, accepted by the user".
 */
export function describeViolation(violation: string): string {
  const budget = violation.match(/^BUDGET: ₹(\d+) > ₹(\d+)/);
  if (budget) return `Budget exceeded. Ordered ₹${budget[1]} against an explicit ₹${budget[2]} limit.`;
  const eta = violation.match(/^ETA: (\d+) > (\d+) min/);
  if (eta) return `Delivery time exceeded. ${eta[1]} minutes against an explicit ${eta[2]}-minute limit.`;
  return `Constraint broken. ${violation}`;
}
