/**
 * Variables with access to models. Instances start without them, because Pi would use some of them
 * by itself, and because commands of an agent have no reason to see them. A test compares this
 * list with the providers of Pi.
 */

/** For machines without a password store. An address can stand before the key. */
export const KEY_VARIABLE = "ATELIER_MODEL_KEY";

const NAMES = new Set([
  KEY_VARIABLE,
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_OAUTH_TOKEN",
  "COPILOT_GITHUB_TOKEN",
  "HF_TOKEN",
]);

/** `GITHUB_TOKEN` and the logins of clouds stay, because commands need them for other things. */
const PATTERN =
  /^(AI_GATEWAY|ANT_LING|ANTHROPIC|AZURE_OPENAI|BASETEN|CEREBRAS|CLOUDFLARE|DEEPSEEK|FIREWORKS|GEMINI|GOOGLE_CLOUD|GROQ|KIMI|META|MINIMAX(_CN)?|MISTRAL|MOONSHOT|NVIDIA|OPENAI|OPENCODE|OPENROUTER|QWEN_\w+|RADIUS|TOGETHER|TYPESAFE|XAI|XIAOMI(_\w+)?|ZAI(_\w+)?)_API_KEY$/;

export const isModelVariable = (name: string): boolean =>
  NAMES.has(name) || PATTERN.test(name);

/** With one of them, a program could act for you in Atelier. */
const ATELIER_KEYS = new Set([
  "ATELIER_SIGNING_KEY",
  "ATELIER_KEY",
  "ATELIER_CONTROLLER_KEY",
]);

/** What a program of an agent gets: no key for models, and none of Atelier. */
export const withoutKeyVariables = (
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(env).flatMap(([name, value]) =>
      value === undefined || isModelVariable(name) || ATELIER_KEYS.has(name)
        ? []
        : [[name, value]],
    ),
  );
