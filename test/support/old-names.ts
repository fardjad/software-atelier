/**
 * The words that the glossary replaced. `names.test.ts` finds them in the code, the labels, the
 * help texts, the instructions, and the documentation.
 */

/** A place that may keep an old word, because it means something else there. */
export interface Kept {
  /** Matches the plain words of a line, as `plainWords` returns them. Without it, all of them. */
  readonly text?: RegExp;
  /** Matches the path of the file. Without it, all files. */
  readonly files?: RegExp;
  readonly why: string;
}

export interface OldName {
  /** What to write instead. */
  readonly use: string;
  /** The term in the glossary that this is about, if there is one. */
  readonly term?: string;
  /** Finds the old words in the plain words of a line, so `docType` and "Doc type" are the same. */
  readonly words?: RegExp;
  /** Finds what only makes sense as it is written, such as a command or a route. */
  readonly exact?: RegExp;
  readonly keep?: readonly Kept[];
}

/** Splits names into words: `PageDocument` and `page-document` both become "page document". */
export const plainWords = (line: string): string =>
  line
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .toLowerCase();

export const OLD_NAMES: readonly OldName[] = [
  {
    use: "server",
    term: "Server",
    words: /\bweb apps?\b/g,
    keep: [
      {
        files: /^test\/agent-(manage|setup)\.test\.ts$/,
        why: "The `app` of a server that the test calls `web`",
      },
      {
        files: /^CHANGELOG\.md$/,
        why: "What it was called in earlier versions",
      },
    ],
  },
  {
    use: "UI",
    term: "UI",
    words: /\bbrowser apps?\b/g,
    keep: [
      {
        text: /\bopen browser app\b|\bbrowser app the code\b/g,
        why: "A browser and the server, one after the other",
      },
      {
        files: /^CHANGELOG\.md$/,
        why: "What it was called in earlier versions",
      },
    ],
  },
  {
    use: "page",
    term: "Page",
    words: /\b(docs?|documents?) (types?|templates?)\b|\bdoc\b|\bdocuments?\b/g,
    keep: [
      {
        text: /\bdocument (base uri|body|head|element|document element|create \w+|get \w+|query \w+|add event|remove event|active element|title|cookie|visibility|hidden|fonts|hasfocus|has focus|exec|root|referrer|location|scrolling|contains)\b|\b(owner|content|global this|window|win|typeof|g|role) document\b|\bdocument undefined\b/g,
        why: "The document of a browser",
      },
      {
        text: /^document$/g,
        files: /App\.tsx$/,
        why: "The document of a browser",
      },
      {
        text: /\b(docs? (path|paths|prefix|dirs?|folders?|segment|tree|explorer|file|files|entry|root|link|links|report(?! documents?)|kind|title|view)|(docs|active|explorer|docs report|initial|index|collapsed) (doc|documents?)( \w+)?|report documents?)\b/g,
        why: "The documentation of the project",
      },
      {
        files:
          /^src\/(infrastructure\/adapters\/docs\/|model\/workspace\/docs\.ts)/,
        why: "The documentation of the project",
      },
      {
        text: /\bconst document\b|\bobserve document\b/g,
        why: "The document of a browser",
      },
      {
        files: /^test\/support\/browser\.ts$/,
        why: "The document of a browser",
      },
      { text: /\bmarkdown documents?\b/g, why: "What a page is made of" },
      { text: /\ba long document\b/g, why: "Any text that an agent reads" },
      { text: /\bdocument max attempts\b/g, why: "To document something" },
    ],
  },
  {
    use: "initiative",
    term: "Initiative",
    words:
      /\bworkspace (config|snapshot)\b|\b(snapshot|snap|get|update|save) config\b/g,
    exact:
      /\/api\/(config|snapshot)\b|(?<!\.atelier\/)\bworkspace\.json\b(?! +# version)/g,
    keep: [
      {
        files:
          /\/(filesystem-repository|command-client\.test|who-did-what\.test)\.ts$/,
        text: /"workspace\.json"/g,
        why: "The file with the version of the data, and what the one of an initiative was called",
      },
      {
        files: /\/instance\/run-instance\.ts$/,
        text: /\bupdate config\b/g,
        why: "A function that Pi expects",
      },
    ],
  },
  {
    use: "open initiative",
    words: /\b(active|activate) initiatives?\b/g,
    exact: /\/activate\b/g,
  },
  { use: "page state", term: "Page state", words: /\biteration states?\b/g },
  {
    use: "drifted, or up to date",
    term: "Drifted",
    words:
      /\bstale\b|\bfresh\b|\boutdated\b|\bout of date\b|\bunaligned\b|\bnot aligned\b|\bneeds? sync\b|\bupstream chang(e|es|ed)\b/g,
    keep: [
      {
        text: /\bfresh (agents?|eyes|clone|round|checks?|one|context|start|workspace)\b/g,
        why: "Somebody or something that starts anew",
      },
      {
        files: /\/(grilling[^/]*|schemas\.ts)$|^test\/grilling\.test\.ts$/,
        text: /\bfresh\b/g,
        why: "A fresh agent checks what was grilled",
      },
      {
        files: /^test\/[^/]*\.test\.ts$/,
        text: /\boutdated\b/g,
        why: "Somebody else saved in between, or a program is older. That is not drift",
      },
      {
        files:
          /^src\/infrastructure\/(controller|protocol|shared|web-server|web-ui\/agents)\//,
        text: /\boutdated\b/g,
        why: "A controller that runs older code than the server",
      },
      {
        files:
          /^src\/infrastructure\/(controller|protocol|web-server\/hub)|^test\/(agent-(sessions|chat|manage)\.test|real\/pi-filter\.real)\.ts$/,
        text: /\bfresh\b/g,
        why: "An instance that starts a task with an empty context",
      },
    ],
  },
  {
    use: "reconcile",
    term: "Reconcile",
    words: /\balign(s|ing)?\b|\bsync(s|ed|ing)?\b|\bsynchroni[sz]e[ds]?\b/g,
    keep: [
      {
        text: /\b(text |vertical )?align (left|right|center|top|middle|bottom|baseline|start|end|items|self|content)\b|\b(text|vertical) align\b/g,
        why: "The layout of a screen",
      },
      {
        text: /\b(exists|stat|lstat|file|readdir|mkdir|mkdtemp|rm|unlink|rename|copy|cp|realpath|chmod|open|close|handle|read|write|spawn|exec|resolve|symlink|append|access|utimes|fsync|gzip|gunzip|transform|build|scan|readlink|deflate|inflate) sync\b|\buse sync external\b|\bflush sync\b/g,
        why: "Functions of Bun, Node.js, and React",
      },
      {
        text: /\bsync (bundles|rects)\b|\bnavigation sync\b|\bconst sync\b|^sync$|\b(scroll|resize) sync\b/g,
        why: "Two parts of the program that show the same. No page is meant",
      },
    ],
  },
  {
    use: "signal",
    term: "Signal",
    words: /\brequests?\b/g,
    keep: [
      {
        text: /\buser requests?\b/g,
        why: "What an agent asks the user",
      },
      {
        files: /^src\/application\/signals\/ask-user\/ask-user\.ts$/,
        text: /\brequests?\b/g,
        why: "What an agent asks the user, as a UserRequest",
      },
      {
        files:
          /^src\/infrastructure\/(controller|listener|protocol|shared|adapters\/(mcp|key-suppliers|secret-store)|web-server\/(server|own-addresses|hub|gate|needs|socket-gate|sign-in-routes|key-routes|server-proof|atelier-tools|usage-log|run-history|saved-outputs|command-route|export-route|listen-route)|web-ui\/(access\/session|agents\/|api|drafts|main|shown-initiative))|^test\/support\/|\.(test|real)\.ts$|^scripts\/|^SECURITY\.md$|\/(run-agents|built-in-agents|reach-atelier-from-other-machines|extend-atelier|explanation\/(signing-in|architecture)|permissions-and-keys|code-organization)\.md$/,
        why: "A request to a web server or a model",
      },
      {
        files: /^src\/(model|application)\/access\//,
        text: /\brequests?\b/g,
        why: "A request to a web server, and what a CLI sends to get a key",
      },
      {
        files:
          /^src\/infrastructure\/(commands\/auth|composition|web-ui\/access)\/|core-commands\.ts$|\/cli\.md$/,
        why: "The command with which a CLI asks for a key",
      },
      {
        text: /\bauth request\b|\baccess requests?\b|\brequest access\b/g,
        why: "What a CLI sends to get a key",
      },
      {
        text: /\b(pull|every) requests?\b|\brejects requests\b|\brequest (json|decision|animation|init|failed|initiative)\b|\bget key request\b/g,
        why: "GitHub, web servers, models, and the verb",
      },
      {
        text: /\brequest tests task\b|\bthe format of a request\b/g,
        why: "The verb, and a request to a web server",
      },
    ],
  },
  {
    use: "task",
    term: "Task",
    words: /\b(signal|work) items?\b/g,
  },
  {
    use: "ready, claimed, waiting, or done as the status of a signal",
    words: /\b(pending|acknowledged|completed) signals?\b/g,
  },
  {
    use: "queue, or send",
    term: "Queue",
    words: /\bbatch(es|ed)?\b|\bflush(es|ed|ing)?\b/g,
    keep: [
      {
        text: /\bbatch (merge|delete|bar|action bar)\b/g,
        why: "Several pages that you selected",
      },
      { text: /\bflush sync\b/g, why: "A function of React" },
      {
        files: /\/(MarkdownViewer\.tsx|search\.ts)$/,
        text: /\bflush\b/g,
        why: "The end of a paragraph while a text is read",
      },
    ],
  },
  {
    use: "claim",
    term: "Claim",
    words:
      /\bleases?\b|\back\b|\backnowledg(e|es|ed|ing|ement)\b|\bpickups?\b/g,
  },
  {
    use: "thread",
    term: "Thread",
    words: /\bconversations?\b/g,
    keep: [
      {
        files:
          /^src\/infrastructure\/controller\/|^test\/agent-instances\.test\.ts$/,
        why: "What an instance and its model said to each other",
      },
      {
        text: /\bits conversation stays\b|\bconversation is still there\b/g,
        why: "What an instance and its model said to each other",
      },
    ],
  },
  {
    use: "iteration",
    term: "Iteration",
    words: /\barchived iterations?\b|\bhistory\b/g,
    exact: /\barchive (close|list)\b/g,
    keep: [
      {
        text: /\barchived iteration choice\b/g,
        why: "The pages that somebody archives, as a part of an IterationChoice",
      },
      {
        files: /^test\/support\/browser\.ts$/,
        why: "The history of a browser",
      },
      {
        text: /\b(window|run|git|browser|chat|full|input) history\b|\bhistory (push|replace|back|state)\b/g,
        why: "The history of a browser, of Git, or of an instance",
      },
      {
        files: /^src\/infrastructure\/(controller|shared|web-server\/hub)/,
        text: /\bhistory\b/g,
        why: "What an instance did",
      },
      {
        files: /\/browser-address\.test\.ts$/,
        why: "The test asks for an address that does not exist any more",
      },
      {
        text: /\b(completed|clear|step|whole|set) history\b|\bhistory (open|save|add|list)\b|\b(into|in the) history\b|\barchived history\b/g,
        why: "Finished steps of a plan, and results of tasks",
      },
    ],
  },
  {
    use: "measure",
    term: "Measure",
    words: /\bhypothes[ie]s( measures?)?\b|\bmetrics?\b/g,
    keep: [
      {
        files: /\/schemas\.ts$/,
        text: /\bhypothesis\b/g,
        why: "A kind of source: something that you assume",
      },
    ],
  },
  {
    use: "impact page, with measures and results",
    term: "Impact page",
    words:
      /\batelier impact\b|\bimpact (reports?|verdicts?)\b|\b(workflow )?telemetry\b|\b(overall|report) verdict\b|\bverdict override\b/g,
    keep: [
      {
        files: /^CHANGELOG\.md$/,
        why: "What earlier versions had",
      },
    ],
  },
  {
    use: "decision",
    term: "Decision",
    words: /\bliving (decisions?|verdicts?)\b/g,
  },
  { use: "replaced", words: /\bsupersed(e|es|ed|ing)\b/g },
  {
    use: "source",
    term: "Source",
    words: /\bdiscovery (sources?|inputs?|notes?)\b/g,
  },
  { use: "glossary", words: /\bliving glossary\b/g },
  {
    use: "one-way",
    term: "One-way door",
    words: /\breversal cost hard\b|\bhard one way\b/g,
    exact: /["'`]?cheap["'`]?,? \|? ?["'`]hard["'`]|`hard`|id: "hard"/g,
  },
  {
    use: "embedded Playbook",
    term: "Embedded Playbook",
    words: /\b(built ?in|default) playbooks?\b/g,
  },
  {
    use: "hyperagentic as the id of the embedded Playbook",
    exact: /\bhyperagentic-software\b/g,
    keep: [
      {
        text: /earlierIds: \["hyperagentic-software"\]/,
        why: "Its id in older data",
      },
    ],
  },
  {
    use: "completion criterion",
    term: "Completion criterion",
    words: /\bphase completion criteri(on|a)\b/g,
  },
  { use: "cover", words: /\bfront pages?\b/g },
  {
    use: "upgrade",
    words: /\b(auto )?migrat(e|es|ed|ing|ion|ions)\b/g,
  },
  {
    use: "archive",
    words: /\babsorb(s|ed)?\b/g,
  },
  {
    use: "role",
    term: "Role",
    words: /\bcapabilit(y|ies)\b|\bimplement hard\b/g,
    keep: [
      {
        text: /\bcapabilities (tools|resources|prompts|editable|section)\b|\b(server|template) capabilities\b/g,
        why: "What an MCP server or a page template can do",
      },
      {
        files:
          /\/templates\.ts$|\/example-playbook\/playbook\.yaml$|\/extend-atelier\.md$/,
        text: /\bcapabilit(y|ies)\b/g,
        why: "What a page template or a part of a program can do",
      },
    ],
  },
  {
    use: "archive, page archive, or onArchive",
    term: "Archive",
    words:
      /\b(close|closes|closed|closing) (an?|the|this|each|every) iterations?\b|\b(on )?close iteration\b/g,
    keep: [
      {
        files: /^CHANGELOG\.md$/,
        why: "What earlier versions had",
      },
    ],
  },
  {
    use: "results of the measures",
    words: /\bassessments?\b/g,
    keep: [
      {
        files: /^CHANGELOG\.md$/,
        why: "What earlier versions had",
      },
      {
        files:
          /\/(iteration-chains\.tsx|iteration-artifacts\.ts|plans\/index\.ts|playbook\/policies(\.test)?\.ts)$|^test\/architecture\.test\.ts$/,
        why: "What old iterations still have",
      },
    ],
  },
  { use: "researcher", words: /\bscouts?\b/g },
  {
    use: "the new commands, as `atelier --help` lists them",
    exact:
      /\biteration close\b|\bimpact (get|save)\b|\brecord-measures\b|\b(list-pages|get-page|upsert-page|patch-page|delete-page|scaffold-docs|list-initiatives|new-initiative|use-initiative|update-config|list-iterations|list-playbooks|list-templates|impact-report|save-impact-report|export-static(?!-site))\b|\bagents set-tools\b|\bcontext --for\b|\batelier (ack|renew|release|overview|context|snapshot|record|agents)\b|\batelier result(?! (list|get)\b)|--lease\b|\brecord\b[^`]* --collection\b/g,
    keep: [
      {
        files: /^test\/commands\.test\.ts$/,
        why: "The test asks for a command that does not exist",
      },
      {
        files: /^(CHANGELOG\.md|test\/architecture\.test\.ts)$/,
        text: /\b(iteration close|impact (get|save))\b/g,
        why: "What earlier versions had",
      },
    ],
  },
  {
    use: "the new actions: comment, reconcile, update-page, or check-measures",
    exact: /\b(batch-comments|update-downstream)\b/g,
  },
  {
    use: "a route that names the initiative, below /api/initiatives/",
    exact:
      /(?<!initiatives)\/api\/(ext|records|role-settings|migrate|inbox|external-agents|comments|signals|pages|agents)\b/g,
  },
  {
    use: "a placeholder with the Playbook, such as [[hyperagentic:block:phase-questions]]",
    exact: /\[\[(block|diagram):/g,
  },
];

/** Files about the past: the instructions for an upgrade, and the results of measurements. */
const NAMES_THE_PAST =
  /^src\/application\/workspace\/check-versions\/(core-upgrades|upgrade-gate)\.ts$|^src\/playbooks\/[^/]+\/(model\/[^/]+\/)?upgrades\.ts$|^test\/(real\/)?upgrade-gate\.(test|real)\.ts$|^test\/support\/exports-0\.2\.0\.json$|^scripts\/measurements\/[^/]+\.json$/;

export interface Place {
  readonly file: string;
  readonly line: number;
  readonly old: string;
  readonly use: string;
}

/** The old names in a file and in its name, which counts as line 0. */
/** Most lines have none of them, so one look is enough there. */
const anyOf = (each: (name: OldName) => RegExp | undefined): RegExp =>
  new RegExp(OLD_NAMES.flatMap((n) => each(n)?.source ?? []).join("|"));
const ANY_WORDS = anyOf((name) => name.words);
const ANY_EXACT = anyOf((name) => name.exact);

export function oldNamesIn(file: string, text: string): Place[] {
  if (NAMES_THE_PAST.test(file)) return [];
  const name = file.slice(file.lastIndexOf("/") + 1);
  return [name, ...text.split("\n")].flatMap((line, i) => {
    const words = plainWords(line);
    if (!ANY_WORDS.test(words) && !ANY_EXACT.test(line)) return [];
    return OLD_NAMES.flatMap(({ use, words: old, exact, keep = [] }) => {
      let rest = words;
      let restOfLine = line;
      for (const kept of keep) {
        if (kept.files && !kept.files.test(file)) continue;
        // The mark keeps the words around it apart.
        rest = kept.text ? rest.replace(kept.text, " | ") : "";
        restOfLine = kept.text ? restOfLine.replace(kept.text, " | ") : "";
      }
      return [
        ...(old ? (rest.match(old) ?? []) : []),
        ...(exact ? (restOfLine.match(exact) ?? []) : []),
      ].map((found) => ({ file, line: i, old: found, use }));
    });
  });
}
