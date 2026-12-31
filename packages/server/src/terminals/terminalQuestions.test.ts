import { expect, it } from "vite-plus/test";

import { questionIn, screenWithoutLogins, withoutLogins } from "./terminalQuestions.ts";

it("knows where Git asks for a login, and at which address, but not as whom", () => {
  const asked = [
    "Username for 'https://github.com': ",
    "Password for 'https://github.com': ",
    "Password for 'https://mira@github.com': ",
    // Somebody has begun to type.
    "Username for 'https://github.com': mir",
  ];
  expect(asked.map(questionIn)).toEqual(asked.map(() => ({ loginAt: "https://github.com" })));
  expect(questionIn("Username for 'http://127.0.0.1:8799': ")).toEqual({ loginAt: "http://127.0.0.1:8799" });
});

it.each([
  "Are you sure you want to continue connecting (yes/no/[fingerprint])? ",
  "Are you sure you want to continue connecting (yes/no)? ",
  "Please type 'yes', 'no' or the fingerprint: ",
  "Enter passphrase for key '/home/mira/.ssh/id_ed25519': ",
  "Enter passphrase for /home/mira/.ssh/id_ed25519: ",
  "mira@nimbus's password: ",
  "[sudo] password for mira: ",
  "[sudo: authenticate] Password: ",
  "[sudo] Mot de passe de mira : ",
])("knows the question %s", (line) => {
  expect(questionIn(line)).toEqual({});
});

it.each([
  "",
  "Compiling loft-link v0.1.0",
  "Building: ",
  "[12/40] linking: ",
  "Checking passwords of 3 users: ",
  "Downloading 45% [=====>     ] ",
  "Is it there (yes/no)? ",
  "Continue? ",
  "$ ",
  "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
  "error: could not read Password for 'https://mira@github.com': ",
  "test: asks Username for 'https://github.com': and goes on\n",
])("takes %j for no question", (line) => {
  expect(questionIn(line)).toBeUndefined();
});

it("hides who signs in with Git, and nothing else", () => {
  expect(
    withoutLogins(
      "Cloning into 'app'...\nUsername for 'https://github.com': ghp_token\nPassword for 'https://ghp_token@github.com': \ndone\n",
    ),
  ).toBe(
    "Cloning into 'app'...\nUsername for 'https://github.com': [not shown]\nPassword for 'https://[not shown]@github.com': \ndone\n",
  );
  const same = [
    "Username for 'https://github.com': ",
    "Username for 'https://github.com': \nnext\n",
    "fatal: could not read Username for 'https://github.com': terminal prompts disabled\n",
  ];
  expect(same.map(withoutLogins)).toEqual(same);
});

it("hides it on a screen too, where it goes on in the next row", () => {
  // As a screen of 40 columns has it.
  const screen = "Cloning into 'app'...\nUsername for 'https://github.com': ghp_to\nken\nremote: denied";
  expect(screenWithoutLogins(screen, 40)).toBe(
    "Cloning into 'app'...\nUsername for 'https://github.com': [not shown]\nremote: denied",
  );
  const other = `${"x".repeat(40)}\nyy\nz`;
  expect(screenWithoutLogins(other, 40)).toBe(other);
});
