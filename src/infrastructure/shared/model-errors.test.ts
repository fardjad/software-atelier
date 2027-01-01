import { expect, test } from "bun:test";
import { explainModelError, modelErrorKind, statusIn } from "./model-errors.ts";

// The services use the same codes for different things, so the text counts as well.
test.each([
  ["401 User not found", "The key for the models was rejected."],
  ["402 Insufficient credits", "The budget of the key"],
  ['403 {"limit_source":"openrouter_key_limit"}', "The budget of the key"],
  ["404 No allowed providers are available", 'refused the model "a/model"'],
  ["400 x/y is not a valid model ID", 'refused the model "a/model"'],
  ["502 Bad gateway", "The model did not answer. 502 Bad gateway"],
  ["The connection broke", "The model did not answer. The connection broke"],
])("explains %s", (message, explanation) => {
  const kind = modelErrorKind(statusIn(message), message);
  expect(explainModelError(kind, "a/model", message)).toContain(explanation);
});
