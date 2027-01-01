import type { PlaybookServerContext } from "../../../../../index.ts";
import {
  codeOfTest,
  isTestFile,
  testsSchema,
} from "../../../model/tests/index.ts";

/** The code of one test. It is read from the project when somebody opens the test. */
export function registerTestRoutes({
  router,
  atelier,
  needs,
  readProjectFile,
}: Pick<
  PlaybookServerContext,
  "router" | "atelier" | "needs" | "readProjectFile"
>): void {
  router.get("/tests/code", needs("read"), async (c) => {
    const { file = "", name = "" } = c.req.query();
    const { tests: [record] = [] } = (await atelier.getSnapshot()).records;
    const { groups } = testsSchema.parse(record?.data ?? {});
    const test = groups
      .find((g) => g.file === file)
      ?.tests.find((t) => t.name === name);
    // Whoever may write the record does not get to read any file with it.
    const text = test && isTestFile(file) ? await readProjectFile(file) : null;
    const found = test && text !== null ? codeOfTest(text, test) : null;
    return found
      ? c.json(found)
      : c.json({ error: "Atelier cannot show the code of this test." }, 404);
  });
}
