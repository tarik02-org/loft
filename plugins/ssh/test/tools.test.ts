import { expect, layer } from "@effect/vitest";
import * as Tool from "@loft/engine/Tool";
import { ProjectFiles } from "@loft/plugin/server/ProjectFiles";
import { makePluginHost } from "@loft/plugin/testing/pluginHost";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import type { SaveHost } from "../src/Host.ts";
import { Hosts } from "../src/server/Hosts.ts";
import { tools } from "../src/server/tools.ts";
import { hasSshd, sshdHere } from "../src/testing/sshdHere.ts";
import { PLUGIN } from "../src/topics.ts";
import { HostsHere, kept, wanted } from "./hostsHere.ts";

/** An agent, with a host whose files are in a folder of the test, and what is in its environment `boat`. */
const agentHere = Effect.fnUntraced(function* (name: string, more: Partial<SaveHost> = {}) {
  const loft = yield* makePluginHost(PLUGIN);
  const { save, trust } = yield* Hosts;
  const { agent, home, key, port, user } = yield* sshdHere();
  const credential = kept(`${name}-key`, { kind: "ssh", agent });
  const host = yield* save(wanted(name, { address: "127.0.0.1", port, user, credential, ...more }));
  const onBoat = new Map<string, Uint8Array>();
  const Files = Layer.mock(ProjectFiles, {
    take: ({ at, path }) => {
      const found = onBoat.get(`${at}:${path}`);
      return found === undefined
        ? Effect.fail(Tool.failed(`No file ${path}`))
        : Effect.succeed(ByteSource.fromBytes(found));
    },
    put: ({ at, path }, content) =>
      Effect.map(Stream.mkUint8Array(ByteSource.content(content)), (bytes) => void onBoat.set(`${at}:${path}`, bytes)),
  });
  yield* Layer.build(tools.pipe(Layer.provide(Files), Layer.provide(loft.layer)));
  const thread = yield* loft.thread();
  yield* loft.equip(thread.projectId, { kind: PLUGIN, name, row: host.id, isMain: false });
  return {
    home,
    onBoat,
    trust: trust(host.id, key),
    use: (tool: string, input: object = {}) => loft.use(thread, `ssh__${tool}`, input),
    intended: (tool: string, input: object) => loft.intended(thread, `ssh__${tool}`, input),
  };
});

layer(HostsHere, { excludeTestServices: true, timeout: "1 minute" })("agents on hosts", (it) => {
  it.effect.skipIf(!hasSshd)("run commands, and read what they printed and how they ended", () =>
    Effect.gen(function* () {
      const { use, trust } = yield* agentHere("runs", { group: "Production", about: "Serves tides.example" });
      yield* trust;
      expect((yield* use("hosts")).text).toBe(
        '{"hosts":[{"host":"runs","group":"Production","about":"Serves tides.example"}]}',
      );
      expect(yield* use("run", { host: "runs", command: "echo one; echo two >&2; exit 3" })).toEqual({
        text: expect.stringMatching(/^(?:one\ntwo|two\none)\n\[Exit code 3\]$/),
        isError: false,
      });
      // Nobody types there, so what reads comes to its end.
      expect((yield* use("run", { host: "runs", command: "cat; true" })).text).toBe("[It printed nothing]");
      const slow = yield* use("run", { host: "runs", command: "echo begun; sleep 30", seconds: 1 });
      expect(slow.isError).toBe(true);
      expect(slow.text).toContain("begun\n[It has not ended within 1 second,");
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!hasSshd)("read and write files, from the home folder on", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { use, trust, home } = yield* agentHere("writes");
      yield* trust;
      yield* fs.makeDirectory(`${home}/site`);
      const lines = Array.from({ length: 2500 }, (_, index) => `line ${index + 1}`);
      yield* use("write", { host: "writes", path: "~/site/notes", content: lines.join("\n") });
      expect(yield* fs.readFileString(`${home}/site/notes`)).toBe(lines.join("\n"));
      const first = yield* use("read", { host: "writes", path: "site/notes" });
      expect(first.text.endsWith("line 2000\n[Lines 1 to 2000 of 2500. Go on with `from`: 2001]")).toBe(true);
      const rest = yield* use("read", { host: "writes", path: `${home}/site/notes`, from: 2499 });
      expect(rest.text).toBe("line 2499\nline 2500");
      expect((yield* use("read", { host: "writes", path: "~" })).text).toBe("site/");
      expect(yield* use("read", { host: "writes", path: "nothing" })).toEqual({
        text: `There is no ${home}/nothing on writes`,
        isError: true,
      });
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!hasSshd)("copy files there and back, and leave nothing of what they could not", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { use, trust, home, onBoat } = yield* agentHere("copies");
      yield* trust;
      const bytes = Uint8Array.from({ length: 300_000 }, (_, index) => index % 251);
      onBoat.set("boat:/work/app.tar", bytes);
      const upload = { host: "copies", at: "boat", from: "/work/app.tar" };
      expect((yield* use("upload", { ...upload, path: "./" })).isError).toBe(false);
      expect(Buffer.compare(yield* fs.readFile(`${home}/app.tar`), bytes)).toBe(0);
      expect((yield* use("upload", { ...upload, path: "no/such/folder/" })).isError).toBe(true);
      expect(yield* fs.readDirectory(home)).toEqual(["app.tar"]);
      yield* use("download", { host: "copies", path: "app.tar", at: "boat", to: "/back/" });
      expect(Buffer.compare(onBoat.get("boat:/back/app.tar") ?? new Uint8Array(), bytes)).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect.skipIf(!hasSshd)("say to the person what they are about to do, on which host and in which group", () =>
    Effect.gen(function* () {
      const { use, trust, intended } = yield* agentHere("asks", { group: "Production" });
      const command = { host: "asks", command: "reboot" };
      const refused = yield* Effect.flip(intended("run", command));
      // The person gets "Trust…" by that, and is not asked about what cannot be.
      expect(refused).toMatchObject({ untrusted: "ssh/asks" });
      expect((yield* use("run", command)).text).toContain("The host key of asks isn't trusted yet");
      yield* trust;
      expect(yield* intended("run", command)).toEqual([{ target: "asks", group: "Production", detail: "reboot" }]);
      expect(yield* intended("upload", { host: "asks", at: "boat", from: "/work/a.txt", path: "/srv/" })).toEqual([
        { target: "asks", group: "Production", detail: "boat: /work/a.txt → /srv/a.txt" },
      ]);
      expect((yield* use("run", { host: "other", command: "ls" })).text).toBe(
        "There is no host other here. There are: asks",
      );
    }).pipe(Effect.scoped),
  );
});
