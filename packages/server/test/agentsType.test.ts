// @module-tag database
import type * as Thread from "@loft/domain/Thread";
import type { TypedStep } from "@loft/domain/TypedStep";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { Requests } from "../src/access/Requests.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { Threads } from "../src/threads/Threads.ts";
import { askedFor, environment, outcomeIn, say, settled, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { lastPosition } from "./support/threads.ts";

// The whole way of an agent that sees a terminal and types into it, with programs as people have them. What becomes of
// what is typed is in `drivenTerminals.test.ts`, and who may type in `levelsAsked.test.ts`.

/** A curses menu, whose chosen row is inverse. It says at the end what was chosen. */
const MENU = `import curses
def menu(screen):
    curses.curs_set(0)
    names, at = ["apples", "pears", "plums"], 0
    while True:
        for row, name in enumerate(names):
            screen.addstr(row, 2, name, curses.A_REVERSE if row == at else 0)
        key = screen.getch()
        if key == curses.KEY_DOWN: at += 1
        elif key == curses.KEY_UP: at -= 1
        elif key == 10: return names[at]
print("chose", curses.wrapper(menu))
`;

const type = (steps: ReadonlyArray<TypedStep>, more: { readonly terminal?: string } = {}) =>
  call("type_in_terminal", { steps, ...more });

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })("an agent at a terminal", (it) => {
  const workplace = Effect.gen(function* () {
    const env = yield* environment((yield* zone).id);
    const created = yield* thread([env]);
    const { id } = created;
    const begin = Effect.fnUntraced(function* (command: string, more: object = { interactive: true }) {
      const begun = resultOf(yield* say(id, call("bash", { command, cwd: env.cwd, background: true, ...more })));
      expect(begun?.text).toContain("goes on beside you as call-");
    });
    const types = Effect.fnUntraced(function* (...steps: ReadonlyArray<TypedStep>) {
      const answer = resultOf(yield* say(id, type(steps)));
      return answer ?? (yield* Effect.die(new Error("Nothing came of the typing")));
    });
    /** Looks again until this is there: a busy machine may take longer than the moment for which typing waits. */
    const sees = (shown: RegExp, where: { readonly terminal?: string } = {}) =>
      say(id, call("see_terminal", where)).pipe(
        Effect.map((items) => resultOf(items)?.text ?? ""),
        waitUntil(`${String(shown)} in the terminal`, (seen) => shown.test(seen)),
      );
    const typesUntil = Effect.fnUntraced(function* (shown: RegExp, ...steps: ReadonlyArray<TypedStep>) {
      const { text } = yield* types(...steps);
      return shown.test(text) ? text : yield* sees(shown);
    });
    return { env, id, thread: created, begin, types, typesUntil, sees };
  });
  const update = Effect.fnUntraced(function* (id: Thread.ThreadId, change: Thread.UpdateThread) {
    yield* (yield* Threads).update(id, change);
  });

  it.effect("works in a REPL, one call for each step", () =>
    Effect.gen(function* () {
      const { id, begin, types, typesUntil } = yield* workplace;
      yield* begin("python3 -q");
      const first = yield* typesUntil(/>>> tide = 6 \* 7\n>>>$/, { text: "tide = 6 * 7", key: "Enter" });
      expect(first).toMatch(/^\[120 × 32, the cursor is at row \d, column 5\]\n/);
      yield* typesUntil(/\nit is 42\n>>>$/, { text: "print('it is', tide)", key: "Enter" });
      yield* types({ key: "Ctrl+D" });
      expect(yield* outcomeIn(id)).toMatchObject({ state: "done", text: expect.stringContaining("it is 42") });
      expect((yield* types({ key: "Enter" })).text).toContain("None of your commands runs");
    }),
  );

  it.effect("chooses in a menu with arrows, and sees which row it is at", () =>
    Effect.gen(function* () {
      const { env, id, begin, types, typesUntil } = yield* workplace;
      yield* (yield* FileSystem.FileSystem).writeFileString(`${env.cwd}/menu.py`, MENU);
      yield* begin("python3 menu.py");
      const steps = [{ key: "ArrowDown" }, { key: "ArrowDown" }, { key: "ArrowUp" }];
      const at = yield* typesUntil(/\n {2}apples\n {2}⟦pears⟧\n {2}plums$/, ...steps);
      expect(at).toContain("a program has the whole screen");
      yield* types({ key: "Enter" });
      expect((yield* outcomeIn(id)).text).toContain("chose pears");
    }),
  );

  it.effect("writes a file with an editor, and stops what does not end by itself", () =>
    Effect.gen(function* () {
      const { env, id, begin, types, typesUntil } = yield* workplace;
      yield* begin("vi notes.txt");
      yield* typesUntil(/\nhigh at six\n/, { text: "ihigh at six" }, { key: "Escape" });
      yield* types({ text: ":wq", key: "Enter" });
      expect((yield* outcomeIn(id)).state).toBe("done");
      expect(yield* (yield* FileSystem.FileSystem).readFileString(`${env.cwd}/notes.txt`)).toBe("high at six\n");
      const other = yield* workplace;
      yield* other.begin("echo listening; sleep 600", {});
      yield* other.sees(/\nlistening$/);
      yield* other.types({ key: "Ctrl+C" });
      expect((yield* outcomeIn(other.id)).text).toContain("listening");
    }),
  );

  it.effect("leaves a password to the person, and goes on after them", () =>
    Effect.gen(function* () {
      const { id: at, begin, types, sees, thread: created } = yield* workplace;
      yield* begin('read -rs -p "Password: " word </dev/tty; echo; read -r -p "Sure? " sure; echo "$word: $sure"');
      const refused = yield* types({ text: "guessed", key: "Enter" });
      expect(refused).toMatchObject({ isError: true, isRefused: true });
      expect(refused.text).toContain("for the person alone");
      const terminals = yield* Terminals;
      const [terminal] = yield* terminals.commands(created);
      const { id } = yield* Effect.fromNullishOr(terminal);
      yield* terminals.write(id, { _tag: "Input", data: "theirs\r" });
      yield* sees(/\nSure\?/);
      yield* types({ text: "y", key: "Enter" });
      expect((yield* outcomeIn(at)).text).toContain("theirs: y");
    }),
  );

  // One that is asked for after a step comes as soon as its program gets there, which nobody can wait for: that it is
  // looked for before each step is in `driving.test.ts`.
  it.effect("types nothing into a password that is asked for while it waits", () =>
    Effect.gen(function* () {
      const { id, begin, types } = yield* workplace;
      // Within the time that a command has for its first word.
      yield* begin('sleep 1.5; read -rs -p "Password: " word </dev/tty; echo; echo "got <$word>"');
      const { isRefused, text } = yield* types({ text: "guessed", key: "Enter" });
      expect(isRefused).toBe(true);
      expect(text).toContain("Nothing was typed: ");
      const terminals = yield* Terminals;
      const printed = yield* Effect.forEach(yield* terminals.commands({ id }), (one) => terminals.text(one.id));
      expect(printed.filter((one) => one.includes("got <"))).toEqual([]);
    }),
  );

  it.effect("goes by the level: asked once for a command on Ask, and not at all on Read", () =>
    Effect.gen(function* () {
      const { id, begin, types, typesUntil, sees } = yield* workplace;
      yield* begin("while read -r word; do echo heard $word; done");
      yield* update(id, { level: "ask" });
      const position = yield* lastPosition(id);
      const request = yield* askedFor(id, type([{ text: "pears", key: "Enter" }]));
      expect(request.ask).toMatchObject({
        action: { kind: "command.type", detail: "while read -r word; do echo heard $word; done" },
        about: "Whatever it types there, for as long as this runs",
      });
      yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
      expect(resultOf(yield* settled(id, position))).toMatchObject({ isError: false });
      yield* sees(/\nheard pears$/);
      yield* typesUntil(/\nheard plums$/, { text: "plums", key: "Enter" });
      yield* update(id, { level: "read" });
      expect(yield* types({ text: "figs", key: "Enter" })).toMatchObject({ isError: true, isRefused: true });
      const seen = resultOf(yield* say(id, call("see_terminal", {})))?.text;
      expect(seen).toContain("heard plums");
      expect(seen).not.toContain("figs");
    }),
  );

  it.effect("is told which commands run where it does not say which one, and which keys there are", () =>
    Effect.gen(function* () {
      const { id, begin, types, sees } = yield* workplace;
      yield* begin("cat -u");
      yield* begin("cat -n");
      expect((yield* types({ text: "a" })).text).toMatch(/Several of your commands are meant.*\n- cat -u\n- cat -n$/);
      yield* say(id, type([{ text: "a", key: "Enter" }], { terminal: "call-2" }));
      yield* say(id, type([{ text: "b", key: "Enter" }], { terminal: "cat -u" }));
      yield* sees(/^.*\na\n {5}1 {2}a$/, { terminal: "call-2" });
      yield* sees(/^.*\nb\nb$/, { terminal: "cat -u" });
      expect((yield* types({ key: "Return" })).text).toContain("There is no key Return. There are: Enter,");
    }),
  );

  it.effect("does all of it from a script too", () =>
    Effect.gen(function* () {
      const { id, env } = yield* workplace;
      const code = `const running = tools.bash({ command: "python3 -q", cwd: ${JSON.stringify(env.cwd)}, interactive: true });
        const said = [];
        for (const text of ["1 + 1", "2 + 2"]) {
          let { screen } = await tools.type_in_terminal({ steps: [{ text, key: "Enter" }] });
          const answered = () => screen.split("\\n").slice(-3);
          while (answered()[0] !== ">>> " + text || answered()[2] !== ">>>") ({ screen } = await tools.see_terminal({}));
          said.push(answered()[1]);
        }
        await tools.type_in_terminal({ steps: [{ key: "Ctrl+D" }] });
        return [...said, (await running).exitCode].join(" ");`;
      expect(resultOf(yield* say(id, call("codemode", { code })))).toMatchObject({ isError: false, text: "2 4 0" });
    }),
  );
});
