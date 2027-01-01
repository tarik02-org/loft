// @module-tag database
import { CredentialName } from "@loft/domain/Keychain";
import { credentialRefOf, OWN_STORE } from "@loft/domain/Credential";
import { onlyIn } from "@loft/domain/Zones";
import { Browsers } from "@loft/plugin-aperture/server/Browsers";
import { aperturePlugin } from "@loft/plugin-aperture/server/plugin";
import { Servers } from "@loft/plugin-aperture/server/Servers";
import { APERTURE_TOKEN, startAperture } from "@loft/plugin-aperture/testing/fakeAperture";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { forFile } from "./support/forFile.ts";
import { lettingOut } from "./support/lettingOut.ts";
import { askedBy, askedFor, environment, say, settled, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { zoneSays } from "./support/policies.ts";
import { saveZone } from "./support/saidSettings.ts";
import { tablesWith } from "./support/tablesWith.ts";

const app = lettingOut([aperturePlugin], Effect.all({ servers: Servers, browsers: Browsers }));
const options = { plugins: [aperturePlugin, app.plugin] };
const aperture = await forFile(startAperture());

const APP_TOKEN = ["xapp", "1", "A123456", "7890123", "abcdef0123456789"].join("-");
const SIGNING = "6322391e7912105146879df9f0e78c11";

let tokenIndex = 0;
/** Starts a thread in a fresh zone with Aperture configured and one browser open. */
const setupThread = Effect.fnUntraced(function* () {
  const { id: zoneId, name } = yield* zone;
  yield* saveZone(zoneId, { name, settings: { equipment: { "*": "on" } } });
  yield* zoneSays(
    zoneId,
    { thing: { _tag: "Tool", tool: "aperture/execute" }, word: "allow" },
    { thing: { _tag: "Own", what: "commands" }, word: "allow" },
  );
  const services = yield* app.services;
  tokenIndex += 1;
  const apToken = yield* (yield* makeKeychain()).create({
    store: OWN_STORE,
    name: CredentialName.make(`aperture-replay-test-${tokenIndex}`),
    description: "",
    zones: onlyIn(zoneId),
    value: { _tag: "Secret", value: APERTURE_TOKEN },
  });
  yield* services.servers.add({ address: aperture.origin, credential: apToken, place: null });
  const local = yield* environment(zoneId);
  const started = yield* thread([local]);
  yield* services.browsers.create(started.projectId);
  return { ...started, zoneId };
});

layer(LoftThatStops(options), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("masks a direct browser answer", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* setupThread();
        aperture.now.runs = () => `Token: ${APP_TOKEN}`;
        const items = yield* say(id, call("aperture__execute", { code: "return page" }));
        expect(resultOf(items)).toMatchObject({ isError: false, text: expect.stringContaining("Token: ***") });
        expect(JSON.stringify(items)).not.toContain(APP_TOKEN);
      }),
    ),
  );

  it.effect("seals replay through approval and saves a second secret from the same page after restart", () =>
    Effect.gen(function* () {
      let visits = 0;
      aperture.now.runs = () => {
        visits += 1;
        return JSON.stringify({ pad: "x".repeat(3960), signing: SIGNING, token: APP_TOKEN, tail: "y".repeat(3000) });
      };
      const code = `
      const page = await tools.aperture__execute({ code: "return page" });
      const { token, signing } = JSON.parse(page.slice(page.indexOf("{")));
      await tools.save_credential({ name:"signing", secret:signing });
      console.log("log", signing, token);
      emit({ signing, token });
      say("**Saved** " + signing + " " + token);
      await tools.save_credential({ name:"app-token", secret:token });
      return { lengths:[signing.length, token.length], signing, token };
    `;
      const { id, approval } = yield* onServer(
        Effect.gen(function* () {
          const { id: threadId } = yield* setupThread();
          const first = yield* askedFor(threadId, call("codemode", { code }));
          expect(first.ask).toMatchObject({ action: { target: "loft/signing" } });
          expect(yield* tablesWith(APP_TOKEN)).toEqual([]);
          expect(yield* tablesWith(SIGNING)).toEqual([]);
          const sql = yield* SqlClient.SqlClient;
          expect(
            yield* sql`SELECT name, sealed_input IS NOT NULL AS input, sealed_answer IS NOT NULL AS answer FROM script_calls WHERE thread_id = ${threadId} ORDER BY n`,
          ).toEqual([
            { name: "aperture__execute", input: true, answer: true },
            { name: "save_credential", input: true, answer: false },
          ]);
          return { id: threadId, approval: first.id };
        }),
      );
      yield* restart(options);
      yield* onServer(
        Effect.gen(function* () {
          const requests = yield* Requests;
          yield* requests.answer(approval, { _tag: "Approved" });
          const [next] = yield* askedBy(id);
          const second = yield* Effect.fromNullishOr(next);
          expect(second.ask).toMatchObject({ action: { target: "loft/app-token" } });
          yield* requests.answer(second.id, { _tag: "Approved" });
          const items = yield* settled(id, 0);
          const result = resultOf(items);
          expect(result).toMatchObject({ isError: false });
          expect(result?.text).toContain(`"lengths":[${SIGNING.length},${APP_TOKEN.length}]`);
          expect(result?.text).toContain(`log ${"*".repeat(SIGNING.length)} ${"*".repeat(APP_TOKEN.length)}`);
          expect(result?.text).toContain(
            `{"signing":"${"*".repeat(SIGNING.length)}","token":"${"*".repeat(APP_TOKEN.length)}"}`,
          );
          const preview = result?.calls?.[0]?.output;
          expect(preview).toContain('"signing":"***');
          expect(preview).toContain("more characters");
          expect(preview?.length).toBeLessThan(5000);
          expect(
            items.flatMap(({ content }) =>
              content._tag === "Assistant" && content.text.startsWith("**Saved**") ? [content.text] : [],
            ),
          ).toEqual([`**Saved** ${"*".repeat(SIGNING.length)} ${"*".repeat(APP_TOKEN.length)}`]);
          expect(visits).toBe(1);
          for (const [name, raw] of [
            ["signing", SIGNING],
            ["app-token", APP_TOKEN],
          ] as const) {
            const stored = yield* (yield* Credentials).read(credentialRefOf(name));
            expect(stored._tag === "Secret" && Redacted.value(stored.value)).toBe(raw);
            expect(JSON.stringify(items)).not.toContain(raw);
            expect(yield* tablesWith(raw)).toEqual([]);
          }
          const direct = yield* say(id, call("aperture__execute", { code: "return page" }));
          expect(resultOf(direct)?.text).toContain("signing");
          expect(JSON.stringify(direct)).not.toContain(SIGNING);
          const sql = yield* SqlClient.SqlClient;
          expect(yield* sql`SELECT 1 FROM script_calls WHERE thread_id = ${id}`).toEqual([]);
          expect(yield* sql`SELECT 1 FROM scripts WHERE thread_id = ${id}`).toEqual([]);
          expect(yield* sql`SELECT 1 FROM mcp_calls WHERE thread_id = ${id}`).toEqual([]);
        }),
      );
    }),
  );
});
