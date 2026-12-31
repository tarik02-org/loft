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
import { beforeEach, expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { forFile } from "./support/forFile.ts";
import { lettingOut } from "./support/lettingOut.ts";
import { askedFor, environment, quiet, say, settled, thread, zone } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { zoneSays } from "./support/policies.ts";
import { saveZone } from "./support/saidSettings.ts";
import { tablesWith } from "./support/tablesWith.ts";

// End-to-end integration tests for opaque secret handles across `aperture__execute`, `codemode`, `save_credential`,
// `bash`, `Access` approvals, and server restarts.

const app = lettingOut([aperturePlugin], Effect.all({ servers: Servers, browsers: Browsers }));
const options = { plugins: [aperturePlugin, app.plugin] };
const aperture = await forFile(startAperture());

beforeEach(() => {
  aperture.now.runs = () => undefined;
});

const APP_TOKEN = ["xapp", "1", "A123456", "7890123", "abcdef0123456789"].join("-");
const BOT_TOKEN = ["xoxb", "1234567890", "abcdefghijklmnopqrstuvwx"].join("-");

let tokenIndex = 0;
/** Starts a thread in a fresh zone with Aperture configured and one browser open, using workspace for commands. */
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
    name: CredentialName.make(`aperture-handle-test-${tokenIndex}`),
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

const countScriptSecrets = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  Effect.map(sql<{ count: number }>`SELECT count(*)::int AS count FROM script_secrets`, ([row]) => row?.count ?? 0),
);

layer(LoftThatStops(options), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect(
    "captures a token from aperture__execute as an opaque handle, saves it via save_credential across a server restart, and wipes it afterward",
    () =>
      Effect.gen(function* () {
        aperture.now.runs = () => `tab: 1\nApp token: ${APP_TOKEN}`;
        const { id, requestId } = yield* onServer(
          Effect.gen(function* () {
            const started = yield* setupThread();
            const code = `
              const page = await tools.aperture__execute({ code: "return token" });
              const handle = page.split("App token: ")[1].trim();
              console.log("handle=" + handle);
              const saved = await tools.save_credential({
                name: "slack-app-token",
                secret: handle,
                description: "Socket mode token",
              });
              return { handle, saved, leakedChars: handle.split("").join(".") };
            `;
            const request = yield* askedFor(started.id, call("codemode", { code }));
            expect(request.ask).toMatchObject({
              _tag: "Approval",
              action: { kind: "credential.add", target: "loft/slack-app-token" },
            });
            // Never plaintext anywhere in PostgreSQL (script_calls, mcp_calls, requests, items, or script_secrets).
            expect(yield* tablesWith(APP_TOKEN)).toEqual([]);
            expect(yield* countScriptSecrets).toBe(1);
            return { id: started.id, requestId: request.id };
          }),
        );

        // Restart the server while waiting for approval to verify sealed handle survives replay.
        yield* restart(options);

        yield* onServer(
          Effect.gen(function* () {
            yield* (yield* Requests).answer(requestId, { _tag: "Approved" });
            const items = yield* quiet(id, 0);
            const result = resultOf(items);
            expect(result).toMatchObject({ isError: false });
            const text = result?.text ?? "";
            expect(text).toContain("loft/slack-app-token");
            expect(text).not.toContain(APP_TOKEN);
            expect(text).not.toContain(Buffer.from(APP_TOKEN).toString("base64"));

            // Real token is stored in Keychain, plaintext is nowhere in the DB, and script_secrets is wiped.
            const stored = yield* (yield* Credentials).read(credentialRefOf("slack-app-token"));
            expect(stored._tag).toBe("Secret");
            if (stored._tag === "Secret") {
              expect(Redacted.value(stored.value)).toBe(APP_TOKEN);
            }
            expect(yield* tablesWith(APP_TOKEN)).toEqual([]);
            expect(yield* countScriptSecrets).toBe(0);

            // Reusing the returned handle outside the script fails cleanly.
            const match = /loft:secret\/[A-Za-z0-9_-]+/.exec(text);
            expect(match).not.toBeNull();
            const returnedHandle = match![0];
            const outside = yield* say(id, call("save_credential", { name: "reused-outside", secret: returnedHandle }));
            expect(resultOf(outside)).toMatchObject({
              isError: true,
              text: expect.stringContaining("no longer valid"),
            });
          }),
        );
      }),
  );

  it.effect(
    "injects an opaque handle into bash env behind Access approval, masks stdout/stderr, and rejects declined or cross-thread use",
    () =>
      onServer(
        Effect.gen(function* () {
          aperture.now.runs = () => `tab: 1\nBot token: ${BOT_TOKEN}`;
          const first = yield* setupThread();
          const second = yield* setupThread();

          const bashCode = `
            const page = await tools.aperture__execute({ code: "return botToken" });
            const handle = page.split("Bot token: ")[1].trim();
            const run = await tools.bash({
              at: "workspace",
              command: 'printf "len=%d raw=%s b64=%s\\n" "\${#SLACK_TOKEN}" "$SLACK_TOKEN" "$(printf %s "$SLACK_TOKEN" | base64 -w0)"',
              credentials: { SLACK_TOKEN: handle },
            });
            return { handle, run };
          `;
          const request = yield* askedFor(first.id, call("codemode", { code: bashCode }));
          expect(request.ask).toMatchObject({
            _tag: "Approval",
            action: {
              kind: "credential.use",
              target: "script/secret",
              called: "a token of Slack from this script",
            },
          });
          expect(JSON.stringify(request.ask)).not.toContain(BOT_TOKEN);

          // While first's script is still running and holding its live handle, another thread cannot use it.
          const [liveRow] = yield* (yield* SqlClient.SqlClient)<{ handleId: string }>`
            SELECT handle_id AS "handleId" FROM script_secrets WHERE thread_id = ${first.id}
          `;
          expect(liveRow).toBeDefined();
          const liveHandle = `loft:secret/${liveRow!.handleId}`;
          const crossThread = yield* say(
            second.id,
            call("codemode", {
              code: `
                const saveErr = await tools.save_credential({ name: "stolen", secret: ${JSON.stringify(liveHandle)} }).catch((e) => e.message);
                const bashErr = await tools.bash({ at: "workspace", command: "echo hi", credentials: { T: ${JSON.stringify(liveHandle)} } }).catch((e) => e.message);
                return { saveErr, bashErr };
              `,
            }),
          );
          const crossText = resultOf(crossThread)?.text ?? "";
          expect(crossText).toContain("no longer valid");
          expect(crossText).not.toContain(BOT_TOKEN);

          // Approve first's bash command: real secret is injected and stdout/base64 are masked.
          yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
          const items = yield* settled(first.id, 0);
          const result = resultOf(items);
          expect(result).toMatchObject({ isError: false });
          const text = result?.text ?? "";
          expect(text).toContain(`len=${BOT_TOKEN.length}`);
          expect(text).not.toContain(BOT_TOKEN);
          expect(text).not.toContain(Buffer.from(BOT_TOKEN).toString("base64"));
          expect(yield* tablesWith(BOT_TOKEN)).toEqual([]);
          expect(yield* countScriptSecrets).toBe(0);

          // Declining Access approval prevents bash from running with the handle and still wipes the handle.
          const declinedReq = yield* askedFor(first.id, call("codemode", { code: bashCode }));
          yield* (yield* Requests).answer(declinedReq.id, { _tag: "Declined" });
          const afterDecline = yield* settled(first.id, items.at(-1)?.position ?? 0);
          expect(resultOf(afterDecline)).toMatchObject({ isError: true });
          expect(resultOf(afterDecline)?.text ?? "").not.toContain(BOT_TOKEN);
          expect(yield* countScriptSecrets).toBe(0);
        }),
      ),
  );
});
