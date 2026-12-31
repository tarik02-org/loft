import { describe, expect, it } from "@effect/vitest";

import { errorIn, isSameError, likelyAmong, signatureOf } from "./likeness.ts";

// These were met by agents in Loft, each told in two ways.
const REPORTS = {
  memory: [
    'Give the sandbox more memory. change_environment said "microsandbox on nimbus can\'t change that"',
    "The linter does not start in a sandbox of 4 GB, and change_environment has no more memory for it",
  ],
  fetch: [
    "git fetch waited silently for a login for ten minutes",
    "A git fetch stood still, as it asked for a login that nobody saw",
  ],
  log: [
    "Logs of CI have color codes and times in every line",
    "The log of a check is hard to read: a time and color codes before each line",
  ],
  name: [
    "save_credential says that the name is taken, and list_credentials does not show it",
    "A credential can't be saved as its name is taken by one that list_credentials leaves out",
  ],
  browser: ["The template sandbox-generic has no browser", "No browser in the sandbox template, so no screenshots"],
  dropped: [
    "Calls that had not begun were dropped as a message came",
    "A message of the person came, and the calls that waited to begin were dropped",
  ],
} as const;

const signature = (happened: string, tool: string | null = "bash", environments: ReadonlyArray<string> = []) =>
  signatureOf({ tool, happened, environments });

const AWAY = "Its program hasn't connected since Loft started, or is no longer responding";
const awayOf = (sandbox: string) => `Environment ${sandbox} is unavailable: ${AWAY}`;
/** What agents reported within an hour in which one server was away: the tool, what happened, and their environments. */
const OUTAGE = [
  [
    "bash",
    `"${awayOf("sandbox-generic-6b0b")}". The same for sandbox-generic-f210. Both had answered some minutes before`,
  ],
  [
    "bash",
    `Each call answers "${awayOf("sandbox-generic-7ee5")}", for more than 8 minutes. Uncommitted work is in it.`,
  ],
  ["bash", `A command returned “${awayOf("sandbox-generic-8adb")}” during an active session.`],
  [
    "bash",
    `The call ended with "Not over after 590 seconds, and sandbox-generic-0baf does not answer: it may still run there". Minutes later each command there fails: "${awayOf("sandbox-generic-0baf")}".`,
  ],
  [
    "bash in a sandbox-generic environment",
    `It ended with "${awayOf("sandbox-generic-c43d")}". Seven tries said the same.`,
  ],
  ["bash, create_environment", `"${awayOf("sandbox-generic-70b6")}". A new sandbox fails with the same words`],
  ["repos__clone", `"${awayOf("sandbox-generic-2fd7")}"`],
  [
    "bash, repos__clone, create_environment",
    `First "Environment sandbox-generic-6c1c is unavailable: SocketCloseError: 1006", then for both: "${AWAY}"`,
  ],
] as const;
/** Others of the same days. No two of them are one fault, and none is that of the outage. */
const OTHERS = [
  ["bash", 'The `bash` tool answered: "Environment studio-desktop is unavailable: spawn bash ENOENT"'],
  [
    "bash",
    "“Environment nimbus is unavailable: ssh 192.0.2.10 failed with exit code 255: ssh: connect to host 192.0.2.10 port 22: Connection refused”",
  ],
  [
    "bash",
    "failed in /tmp/_jb_script.py line 315: “TypeError: _path_glob() got an unexpected keyword argument 'case_sensitive'”",
  ],
  [
    "create_environment",
    '"10 sandboxes are awake, and the limit is 10 … One goes to sleep automatically when nothing runs there for a while"',
  ],
  ["codemode", `"Failed to load QuickJS: Cannot find module 'quickjs-wasi/quickjs.wasm'"`],
  ["change_environment", '"microsandbox on nimbus can\'t change that"'],
] as const;

const refused = (host: string) => `It said "The key of ${host} is not the one that is known"`;
const late = (tool: string) => signature('"The request took too long and was given up"', tool);

describe("what is the same for certain", () => {
  it("is the same error of the same tool, whatever is said around it and whichever place it names", () => {
    const one = signature('It said "Lock 4f1c09aa12 of /work/loft/a is held since 12:04:55"');
    expect(one).not.toBeNull();
    expect(signature('Twice in a row: "Lock 77be01cd34 of /work/web/b is held since 9:15"')).toBe(one);
    expect(signature('It said "Lock 4f1c09aa12 of /work/loft/a is held since 12:04:55"', "pulls__read")).not.toBe(one);
    expect(signature('It said "Lock 4f1c09aa12 of /work/loft/a is free since 12:04:55"')).not.toBe(one);
  });

  it("is also a part of that error, unless it is only a few words", () => {
    const whole = signature('"No template is usual here. There are none at all: the person adds them in Settings"');
    const part = signature('It ended with "There are none at all: the person adds them in Settings."');
    expect(isSameError(whole, part)).toBe(true);
    expect(isSameError(part, whole)).toBe(true);
    expect(isSameError(whole, signature('"There are none at all: the person adds them in Settings"', "git"))).toBe(
      false,
    );
    expect(isSameError(whole, signature('"There are none at all"'))).toBe(false);
    expect(isSameError(null, null)).toBe(false);
  });

  it("is one fault for all that reported an outage, each with a sandbox of its own", () => {
    const [first = null, ...others] = OUTAGE.map(([tool, happened]) => signature(happened, tool));
    expect(others.filter((other) => !isSameError(first, other))).toEqual([]);
  });

  it("is not another fault of the same tool or environment", () => {
    const all = [OUTAGE[0], ...OTHERS].map(([tool, happened]) => signature(happened, tool, ["nimbus"]));
    expect(all).not.toContain(null);
    const same = all.flatMap((one, at) => all.slice(at + 1).filter((other) => isSameError(one, other)));
    expect(same).toEqual([]);
  });

  it("leaves out the names of environments, and no other names", () => {
    const [pear, plum] = [
      signature(refused("pear"), "ssh__run", ["pear"]),
      signature(refused("plum"), "ssh__run", ["plum"]),
    ];
    expect(isSameError(pear, plum)).toBe(true);
    expect(isSameError(pear, signature(refused("plum"), "ssh__run"))).toBe(false);
    expect(isSameError(pear, signature(refused("plum"), "git fetch", ["plum"]))).toBe(true);
  });

  it("asks for the same tool where the error does not say what it is about", () => {
    expect(isSameError(late("issues__read"), late("pulls__read"))).toBe(false);
    expect(isSameError(late("issues__read, pulls__read"), late("pulls__read"))).toBe(true);
    expect(isSameError(late("git fetch"), late("git push"))).toBe(false);
  });

  it("is nothing that says too little", () => {
    expect(signature("It failed")).toBeNull();
    expect(signature("Error 500")).toBeNull();
  });

  it("goes by the longest words that are quoted", () => {
    expect(errorIn('`bash` ended with "exit code 1" and "Linting could not start here"')).toBe(
      "Linting could not start here",
    );
    expect(errorIn("I called `list_credentials` twice")).toBeUndefined();
  });
});

describe("what is likely the same", () => {
  it.each(Object.entries(REPORTS))("finds %s in other words, before all else", (name, [first, second]) => {
    const all = Object.entries(REPORTS).map(([key, [text]]) => ({ key, text }));
    expect(first).not.toBe(second);
    expect(likelyAmong(second, all, ({ text }) => text)[0]?.key).toBe(name);
  });

  it("finds nothing for what nobody has reported", () => {
    const all = Object.values(REPORTS).map(([text]) => text);
    expect(likelyAmong("Voice messages of Telegram arrive as empty files", all, (text) => text)).toEqual([]);
    expect(likelyAmong("", all, (text) => text)).toEqual([]);
  });
});
