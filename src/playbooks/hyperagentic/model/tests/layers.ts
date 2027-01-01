/**
 * The layers of the test pyramid. A good test is fast, depends on nothing else, and says exactly
 * what broke. Each layer gives up a bit more of that, and shows something that no lower one can. So
 * there is no right number of tests: each test above the lowest layer needs a reason to be there.
 */
export const TEST_LAYERS = [
  "smoke",
  "e2e",
  "acceptance",
  "external-contract",
  "component",
  "contract",
  "unit",
  "narrow-integration",
] as const;

export type TestLayerId = (typeof TEST_LAYERS)[number];

export interface TestLayer {
  readonly label: string;
  /** 0 is the lowest. Two layers beside each other have the same height. */
  readonly height: number;
  /** What its tests show. */
  readonly shows: string;
  readonly givesUp: string;
  /** What a reason for this layer has to say. */
  readonly asks: string;
}

export const LAYER_INFO: Readonly<Record<TestLayerId, TestLayer>> = {
  unit: {
    label: "Unit",
    height: 0,
    shows:
      "A rule works, for each of its cases. Nothing outside the program is needed.",
    givesUp: "Nothing. So this is where a test belongs unless it cannot.",
    asks: "It needs no reason.",
  },
  "narrow-integration": {
    label: "Narrow integration",
    height: 0,
    shows:
      "One part of the program fits one thing outside it, such as the disk, a database, or the format of a request.",
    givesUp: "It can depend on one real thing, so it is slower and needs it.",
    asks: "Which one thing does it connect to, and what could only that show?",
  },
  component: {
    label: "Component",
    height: 1,
    shows:
      "The parts of one program work together behind its public interface. Everything around it is played.",
    givesUp: "A failure can have many causes, and each test sets up more.",
    asks: "What can go wrong between the parts that no test of one part shows?",
  },
  contract: {
    label: "Contract",
    height: 1,
    shows:
      "Two programs that you own agree on what they send each other, so one can be played in the tests of the other.",
    givesUp: "It needs both sides to run the same checks.",
    asks: "Which two programs have to agree, and on what?",
  },
  acceptance: {
    label: "Acceptance",
    height: 2,
    shows:
      "The whole system does what its user asked for. The systems of others are played.",
    givesUp: "It is slower, and a failure only says that something is wrong.",
    asks: "Which need of a user does it show that takes the whole system?",
  },
  "external-contract": {
    label: "External system contract",
    height: 2,
    shows: "A real system of others behaves as the one that your tests play.",
    givesUp:
      "It needs something that you do not control, so it can fail without a change of yours.",
    asks: "Which played system does it compare with the real one?",
  },
  e2e: {
    label: "End-to-end",
    height: 3,
    shows:
      "The most important things that a user does work with everything real.",
    givesUp: "It is slow, and everything around it can make it fail.",
    asks: "What can only go wrong when everything is real?",
  },
  smoke: {
    label: "Smoke",
    height: 4,
    shows: "The system that you built or deployed starts and answers.",
    givesUp: "It says almost nothing about what the system does.",
    asks: "What can be broken in a build although all other tests pass?",
  },
};

/** These check how two things fit, beside the layers that run more and more of the system. */
export const LAYERS_BESIDE: ReadonlySet<TestLayerId> = new Set([
  "narrow-integration",
  "contract",
  "external-contract",
]);

/** What a test can use outside of its own program. Each makes it slower or less certain. */
export const OUTSIDE = {
  disk: "the real disk",
  network: "a real network",
  programs: "other programs",
  clock: "real time",
  browser: "a browser",
  account: "the account of a user",
} as const;
export type Outside = keyof typeof OUTSIDE;

export const heightOf = (layer: TestLayerId): number =>
  LAYER_INFO[layer].height;
