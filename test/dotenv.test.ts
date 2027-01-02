/** Which files agents must not read, by their names. */
import { expect, test } from "bun:test";
import { isSecretDotenv } from "../src/infrastructure/shared/dotenv.ts";

test("Windows opens the same secrets with other names", () => {
  const names = [
    "prod.env::$DATA",
    "prod.env:x",
    "prod.env ",
    "a\\prod.env. .",
  ];
  for (const name of [...names, "C:prod.env::$DATA", ".env:x.example"]) {
    expect([name, isSecretDotenv(name, "win32")]).toEqual([name, true]);
  }
  for (const name of [
    "C:\\a\\..\\notes.txt",
    ".env.example",
    "my.environment",
  ]) {
    expect([name, isSecretDotenv(name, "win32")]).toEqual([name, false]);
  }
  // Elsewhere, this is the name of another file.
  expect(isSecretDotenv("prod.env:x", "linux")).toBe(false);
});
