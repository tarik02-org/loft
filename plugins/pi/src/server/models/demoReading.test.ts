import { expect, it } from "vite-plus/test";

import { readMessage } from "./demoReading.ts";

it.each([
  ["an automation", "<automation>\nThis message was set up earlier.\n</automation>"],
  [
    "comments on lines",
    "<comments-0a1b>\nThe person comments.\n\n<lines-0a1b>\n{}\n+x\n</lines-0a1b>\n</comments-0a1b>",
  ],
  ["quotations", "<quotations-0a1b>\nThe person quotes.\n</quotations-0a1b>"],
  ["skills", "<skills>\nThe message above calls these.\n\n# Skill: forms\n</skills>"],
  [
    "the agent of another thread",
    '<from-agent-0a1b thread="loft:thread/1" title="Quay">\nThe agent of another thread wrote it.\n</from-agent-0a1b>',
  ],
  ["equipment and context", "<equipment>\nNobody wrote it.\n</equipment>\n\n<context>\nNobody wrote it.\n</context>"],
])("takes only the command for one, with %s behind it", (_what, behind) => {
  expect(readMessage(`$ ls\n\n${behind}`).text).toBe("$ ls");
});

it("reads the files, captures and news around the words", () => {
  const read = readMessage(
    [
      "<record>\n\n# What was said\n\n$ rm x\n\n</record>",
      "Look at\n\nthis",
      '<captures-0a1b>\nThe person attached it.\n\n<capture-0a1b>\n{"title":"A page"}\n<b>\n</capture-0a1b>\n</captures-0a1b>',
      '<attachments>\n[{"name":"a.txt"}]\n</attachments>',
      '<events>\nNobody wrote it.\n\n{"_tag":"Emitted","call":"call-1"}\n</events>',
    ].join("\n\n"),
  );
  expect(read).toEqual({
    text: "Look at\n\nthis",
    files: ["a.txt"],
    captures: ["A page"],
    woken: ["Emitted of call-1"],
    notes: [],
  });
});

it("reads a message that nobody wrote as it is", () => {
  const outcome =
    '<outcome-0a1b call="call-1" tool="bash" state="done">\nNobody wrote this message.\ntested\n</outcome-0a1b>';
  expect(readMessage(outcome).text).toBe(outcome);
});
