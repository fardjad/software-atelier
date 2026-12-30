/** Why there is no initiative to work with, and why an id cannot be used. */

export class NoInitiativeError extends Error {
  constructor() {
    super(
      'This workspace has no initiative yet. Create one in the browser, or with atelier init --title "<title>".',
    );
    this.name = "NoInitiativeError";
  }
}

export class InitiativeNotFoundError extends Error {
  constructor(
    id: string,
    /** Why Atelier does not use it, although it is there. */
    reason?: string,
  ) {
    super(reason ?? `Initiative "${id}" not found`);
    this.name = "InitiativeNotFoundError";
  }
}

/** A new record cannot get its id from its title, so somebody has to choose one. */
export class RecordIdError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RecordIdError";
  }
}

export class InitiativeIdError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InitiativeIdError";
  }
}

export class WorkspaceNotEmptyError extends Error {
  readonly first: { readonly id: string; readonly title: string };

  constructor(first: { readonly id: string; readonly title: string }) {
    super(`This workspace has an initiative already: "${first.id}".`);
    this.name = "WorkspaceNotEmptyError";
    this.first = first;
  }
}
