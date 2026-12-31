// @module-tag database
import { CredentialRef } from "@loft/domain/Credential";
import type { SentCredential } from "@loft/domain/MessageCredential";
import { ASK_TOOL } from "@loft/domain/OwnTool";
import type { Answer } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { expect, layer } from "@effect/vitest";

import { answerRequest } from "../src/actions/answerRequest.ts";
import { Requests } from "../src/access/Requests.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { Threads } from "../src/threads/Threads.ts";
import { environment, say, settled, start, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { tablesWith } from "./support/tablesWith.ts";

const VALUE = "asked-7c/Qx+52mPwLrUv";
const LOGIN = "asked-9d/Rw+63nQyMsTx";

let made = 0;
type New = Extract<SentCredential, { readonly _tag: "New" }>;
const entered = (value: New["value"] = { _tag: "Secret", value: VALUE }, zones: New["zones"] = null): New => {
  made += 1;
  return { _tag: "New", name: `asked-${made}`, value, zones };
};
const refOf = ({ name }: { readonly name: string }) => CredentialRef.make(`loft/${name}`);
const given = (one: New): Answer => ({ _tag: "Given", ref: refOf(one) });

const NEED = { need: "To publish the release", kind: "token", service: "GitHub" };
const asking = (more: object = {}) => call("ask_for_credential", { ...NEED, ...more });
const fromScript = (more: object = {}) => `tools.ask_for_credential(${JSON.stringify({ ...NEED, ...more })})`;
const lastOf = Effect.fnUntraced(function* (id: ThreadId) {
  return (yield* (yield* Threads).itemsAfter(id, 0)).at(-1)?.position ?? 0;
});
/** What a thread or a subagent of it asks for now. */
const open = Effect.fnUntraced(function* (id: ThreadId) {
  const [request] = yield* (yield* Requests).ofThread(id).pipe(
    Effect.map((all) => all.filter(({ answer }) => answer === null)),
    waitUntil("the agent to ask", (all) => all.length > 0),
  );
  return yield* Effect.fromNullishOr(request);
});
/** Has an agent ask, and a person answer; what the agent has done with it by then. */
const answered = Effect.fnUntraced(function* (
  id: ThreadId,
  text: string,
  answer: Answer,
  ...credentials: ReadonlyArray<SentCredential>
) {
  const before = yield* lastOf(id);
  yield* start(id, text);
  const request = yield* open(id);
  yield* answerRequest(request.id, answer, { credentials });
  return { request, items: yield* settled(id, before) };
});
const names = Effect.flatMap(Credentials, ({ list }) => Effect.map(list, (all) => all.map(({ ref }) => ref)));

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("gives the agent the name of a new one, and has its value nowhere", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const { id } = yield* thread([env]);
      const [token, login, scripted] = [
        entered(),
        entered({ _tag: "Login", username: "octocat", password: LOGIN }),
        entered(),
      ];
      const { items, request } = yield* answered(id, asking(), given(token), token);
      const ofLogin = yield* answered(id, asking({ kind: "login", service: "Jira" }), given(login), login);
      const code = `return await ${fromScript({ service: "GitLab" })};`;
      const inScript = yield* answered(id, call("codemode", { code }), given(scripted), scripted);
      const used = yield* say(
        id,
        call("bash", { command: 'printf %s "$TOKEN" > token', cwd: env.cwd, credentials: { TOKEN: refOf(token) } }),
      );
      const seen = {
        ref: refOf(token),
        told: resultOf(items)?.text,
        ask: request.ask,
        answers: (yield* (yield* Requests).ofThread(id)).map(({ answer }) => answer),
        refs: [token, login, scripted].map(refOf),
        login: resultOf(ofLogin.items)?.text,
        script: resultOf(inScript.items)?.text,
        isUsed: resultOf(used)?.isError === false,
        file: yield* (yield* FileSystem.FileSystem).readFileString(`${env.cwd}/token`),
        values: [yield* tablesWith(VALUE), yield* tablesWith(LOGIN)],
        control: yield* tablesWith(refOf(token)),
      };
      expect(seen.values).toEqual([[], []]);
      // The name is there, so looking for a value would find it too.
      expect(seen.control).toContain("requests");
      expect(seen.ask).toEqual({
        _tag: "Credential",
        kind: "secret",
        purpose: "To publish the release",
        service: "GitHub",
      });
      expect(seen.told).toContain(seen.ref);
      expect(seen.login).toContain(seen.refs[1]);
      expect(seen.script).toContain(seen.refs[2]);
      // What it is given it may use, and nothing else was asked.
      expect(seen.answers).toEqual(seen.refs.map((ref) => ({ _tag: "Given", ref })));
      expect([seen.isUsed, seen.file]).toEqual([true, VALUE]);
    }),
  );
  it.effect("does not ask for the same again in a turn once the person has declined, whatever it says then", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const code = `
        const said = [];
        for (const again of [
          () => ${fromScript()},
          () => ${fromScript({ need: "It is urgent", address: "https://api.github.com", kind: "login" })},
        ]) {
          said.push(await again().catch((error) => error.message));
        }
        return said;
      `;
      const { items } = yield* answered(id, call("codemode", { code }), { _tag: "Declined", note: "Use the mirror" });
      const asked = (yield* (yield* Requests).ofThread(id)).length;
      // Who has said something else by now may be asked again.
      yield* start(id, asking());
      const again = yield* open(id);
      yield* answerRequest(again.id, { _tag: "Declined" });
      const seen = { said: resultOf(items)?.text ?? "", asked };
      expect(seen.said).toContain("Use the mirror");
      expect(seen.said).toContain("This was declined just now");
      expect(seen.asked).toBe(1);
    }),
  );
  it.effect("gives what a person took out of an answer to a question, and has its value nowhere", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const { id } = yield* thread([env]);
      const [token, late] = [entered(), entered()];
      const question = call(ASK_TOOL, { questions: [{ name: "Access", question: "How does it get in?" }] });
      const said: Answer = { _tag: "Said", said: [{ chosen: [], words: `With ${refOf(token)}` }] };
      const { items, request } = yield* answered(id, question, said, token);
      const tooLate = yield* Effect.flip(answerRequest(request.id, said, { credentials: [late] }));
      const used = yield* say(
        id,
        call("bash", { command: 'printf %s "$TOKEN" > token', cwd: env.cwd, credentials: { TOKEN: refOf(token) } }),
      );
      const seen = {
        ref: refOf(token),
        late: refOf(late),
        told: resultOf(items),
        answers: (yield* (yield* Requests).ofThread(id)).map(({ answer }) => answer),
        tooLate,
        isUsed: resultOf(used)?.isError === false,
        names: yield* names,
        values: yield* tablesWith(VALUE),
      };
      expect(seen.told?.text).toContain(`- ${seen.ref} (secret)`);
      // The name is Loft's own word, and only what they wrote is theirs.
      expect(seen.told?.byPerson).toEqual([`With ${seen.ref}`]);
      expect(seen.answers).toMatchObject([{ _tag: "Said", credentials: [{ ref: seen.ref, kind: "secret" }] }]);
      expect(seen.isUsed).toBe(true);
      expect(seen.tooLate).toMatchObject({ reason: "Answered" });
      expect(seen.names).toContain(seen.ref);
      expect(seen.names).not.toContain(seen.late);
      expect(seen.values).toEqual([]);
    }),
  );
});
