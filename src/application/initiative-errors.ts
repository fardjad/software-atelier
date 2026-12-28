/** Why there is no initiative to work with. */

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

export class InitiativeIdError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InitiativeIdError";
  }
}
