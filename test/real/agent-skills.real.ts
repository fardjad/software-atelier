/** The skills that other tests have in place of those that Pi loads from its folders. */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { loadSkillsFromDir } from "@earendil-works/pi-coding-agent";
import { temporaryFolder, testDisk } from "../support/memory-disk.ts";
import { skillsIn } from "../support/played-pi.ts";

test("Pi finds the same skills, and has the same problem with one that says nothing", async () => {
  const dir = await temporaryFolder();
  for (const [name, text] of [
    ["fine", "---\nname: fine\ndescription: About fine\n---\nDo it.\n"],
    ["bad", "No header"],
  ] as const) {
    await testDisk.makeFolder(join(dir, name));
    await testDisk.write(join(dir, name, "SKILL.md"), text);
  }
  const important = ({ skills, diagnostics }: ReturnType<typeof skillsIn>) => ({
    skills: skills.map(({ name, description, filePath, baseDir }) => ({
      name,
      description,
      filePath,
      baseDir,
    })),
    problems: diagnostics.map(({ type, message, path }) => ({
      type,
      message,
      path,
    })),
  });
  const ofPi = important(loadSkillsFromDir({ dir, source: "user" }));
  expect(important(skillsIn(dir))).toEqual(ofPi);
  expect(ofPi.skills).toHaveLength(1);
  expect(ofPi.problems).toHaveLength(1);
});
