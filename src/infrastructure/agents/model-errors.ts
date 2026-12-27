/** What a failed request to the models means for the user. */
export type ModelErrorKind = "key" | "budget" | "model" | "other";

/**
 * Tells a wrong key from a used-up budget and a refused model. The services use the same codes
 * for different things, so the text counts as well.
 */
export function modelErrorKind(status: number, text: string): ModelErrorKind {
  if (status === 401) return "key";
  const budget =
    /limit_source|insufficient (credits|funds|quota)|credit|budget|key limit|spend/i;
  if (status === 402 || (status === 403 && budget.test(text))) return "budget";
  const model =
    /model|provider|endpoint|data policy|not (allowed|available|supported)/i;
  if ([400, 403, 404, 503].includes(status) && model.test(text)) return "model";
  return "other";
}

/** The status code at the start of an error message, such as "402 Insufficient credits". */
export function statusIn(message: string): number {
  return Number(/(?:^|\D)([45]\d\d)(?:\D|$)/.exec(message)?.[1] ?? 0);
}

export function explainModelError(
  kind: ModelErrorKind,
  model: string,
  message: string,
): string {
  switch (kind) {
    case "key":
      return "The key for the models was rejected.";
    case "budget":
      return "The budget of the key for the models is used up.";
    case "model":
      return `The service refused the model "${model}". Choose another one in the settings, or allow it for this key.`;
    default:
      return `The model did not answer. ${message}`.trim();
  }
}
