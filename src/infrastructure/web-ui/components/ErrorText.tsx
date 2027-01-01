export const messageOf = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

/** Why something failed. A screen reader says it at once. */
export const ErrorText = ({ error }: { readonly error: string | null }) =>
  error && (
    <p
      role="alert"
      className="whitespace-pre-line text-xs"
      style={{ color: "var(--danger-text)" }}
    >
      {error}
    </p>
  );
