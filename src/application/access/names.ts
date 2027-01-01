const LONGEST = 80;

/** A name that somebody typed, for a person or a key. */
export function cleanName(name: string): string {
  const clean = name.normalize("NFC").replaceAll(/\s+/gu, " ").trim();
  if (!clean) throw new Error("The name is empty.");
  if (clean.length > LONGEST) {
    throw new Error(`The name is longer than ${LONGEST} characters.`);
  }
  // Also characters that change the direction of the text, which can make two names look the same.
  if (/[\p{Cc}\p{Cf}]/u.test(clean)) {
    throw new Error("The name has characters that cannot be seen.");
  }
  return clean;
}
