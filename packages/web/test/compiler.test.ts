import { transform } from "oxc-transform-react";
import { expect, it } from "vite-plus/test";

import { OPTIONS } from "../build/compiled.ts";

/** All that may have components, by their files. */
const SOURCES: Readonly<Record<string, string>> = import.meta.glob(
  [
    "../src/**/*.{ts,tsx}",
    "../../client/src/**/*.{ts,tsx}",
    "../../ui/src/**/*.{ts,tsx}",
    "../../plugin/src/**/*.{ts,tsx}",
    "../../desktop/pages/**/*.{ts,tsx}",
    "../../../plugins/*/src/{client,web}/**/*.{ts,tsx}",
    "!**/*.test.{ts,tsx}",
  ],
  { query: "?raw", import: "default", eager: true },
);

/** The functions of a file that are called as hooks are, each as it is compiled. */
const hooksIn = (code: string) =>
  [
    ...code.matchAll(
      /^(?:export )?(?:function (?<hook>use[A-Z]\w*)\(|const (?<other>use[A-Z]\w*) = \([^\n]*=>)(?<body>.*?)^(?:\}|\);)/gms,
    ),
  ].map(({ groups = {} }) => ({ name: groups["hook"] ?? groups["other"] ?? "", body: groups["body"] ?? "" }));

it("has a hook compiled that makes functions, also if it calls no other", async () => {
  const left: Array<string> = [];
  for (const [file, code] of Object.entries(SOURCES).filter(([, text]) => /\buse[A-Z]/.test(text))) {
    const { code: made } = await transform(file, code, OPTIONS);
    left.push(
      ...hooksIn(made)
        .filter(({ body }) => !/\b_c\(/.test(body) && !/(?<![.\w])use(?:[A-Z]\w*)?\(/.test(body) && body.includes("=>"))
        .map(({ name }) => `${file}: ${name}`),
    );
  }
  // One begins with "use memo", or the compiler leaves it as it is.
  expect(left).toEqual([]);
});

it("has the React Compiler pass over no component and no hook", async () => {
  const files = Object.entries(SOURCES);
  expect(files.length).toBeGreaterThan(300);
  const passedOver: Array<string> = [];
  for (const [file, code] of files) {
    // One after another: each is done in a thread of its own, and there are hundreds.
    const { errors } = await transform(file, code, OPTIONS);
    passedOver.push(...errors.map(({ message, codeframe }) => `${file}: ${codeframe ?? message}`));
  }
  expect(passedOver).toEqual([]);
});
