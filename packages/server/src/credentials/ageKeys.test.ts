import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { expect, it } from "@effect/vitest";

import { generateAge, importAge } from "./ageKeys.ts";

const why = (text: string) => Effect.map(Effect.flip(importAge(text)), ({ message }) => message);

it.live("takes a key as `age-keygen` writes it, and says why it cannot take another", () =>
  Effect.gen(function* () {
    const made = yield* generateAge;
    const identity = Redacted.value(made.identity);
    const file = `# created: 2026-12-26T12:00:00+02:00\r\n# public key: ${made.recipient}\r\n${identity}\r\n`;
    expect(yield* importAge(file)).toEqual(made);

    expect(yield* why(made.recipient)).toContain("public key");
    expect(yield* why(identity.slice(0, -3))).toContain("damaged");
    expect(yield* why(`${identity}\n${identity}`)).toContain("several");
    expect(yield* why("-----BEGIN AGE ENCRYPTED FILE-----\nabc")).toContain("passphrase");
    expect(yield* why("AGE-PLUGIN-YUBIKEY-1QQP")).toContain("device");
    expect(yield* why("-----BEGIN OPENSSH PRIVATE KEY-----")).toContain("no `age` key");
    // What was wrong is told without the key.
    expect(yield* why(identity.slice(0, -3))).not.toContain(identity.slice(20, 40));
  }),
);
