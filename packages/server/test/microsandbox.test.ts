// @module-tag database
import { expect, layer } from "@effect/vitest";
import { ProviderId } from "@loft/domain/Template";
import { Servers } from "@loft/plugin-microsandbox/server/Servers";
import { serveHere } from "@loft/utils/testing/serveHere";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as NodeServices from "@effect/platform-node/NodeServices";

import { PROGRAMS } from "../src/environments/ProgramFiles.ts";
import { makeFolderMachines } from "../src/machines/folderMachines.ts";
import { Machines } from "../src/machines/Machines.ts";
import { forFile } from "./support/forFile.ts";
import { arrived, endMachines, folders, MISSING_IMAGE, template } from "./support/kits/machinery.ts";
import {
  makeProgram,
  microsandboxPlugins,
  microsandboxServers,
  serversOnEnvironments,
} from "./support/kits/microsandboxKit.ts";
import { AllUpdates } from "../src/updates/AllUpdates.ts";
import { environment, say, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";

endMachines();

/** A Loft gives the command only if it has the program. */
const files = await forFile(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const folder = yield* fs.makeTempDirectory();
    yield* Effect.forEach(Object.values(PROGRAMS["loft-microsandbox"].files), (name) =>
      fs.writeFileString(`${folder}/${name}`, name),
    );
    yield* fs.writeFileString(`${folder}/loft-microsandbox.version`, "99.0.0\n");
    return folder;
  }).pipe(Effect.provide(NodeServices.layer)),
);

const wordOf = Effect.gen(function* () {
  const { path } = yield* (yield* microsandboxServers).invite;
  return path.slice(path.lastIndexOf("/") + 1);
});
layer(LoftTest({ plugins: microsandboxPlugins, variables: { LOFT_LINK_DIR: files } }), {
  excludeTestServices: true,
  timeout: "1 minute",
})((it) => {
  it.effect("makes environments there, where agents work, and which sleep and wake", () =>
    Effect.gen(function* () {
      const program = yield* makeProgram(yield* makeFolderMachines({ ...(yield* folders()), missing: MISSING_IMAGE }));
      const first = yield* program.stay({ invitation: yield* wordOf });
      expect(yield* first.word).toBe("welcome");
      const [server] = yield* (yield* microsandboxServers).list;
      // Its program is older than the one that this Loft gives out, and it is told how a person updates it.
      expect((yield* (yield* AllUpdates).now).things).toContainEqual(
        expect.objectContaining({
          name: "Loft Microsandbox",
          at: server?.name,
          version: server?.version,
          newer: "99.0.0",
          way: expect.objectContaining({ _tag: "Script", path: expect.stringContaining("/link/loft-microsandbox/") }),
        }),
      );
      const { id: zoneId } = yield* zone;
      const { id: templateId } = yield* template({ id: server?.providerId ?? ProviderId.make("none") }, [zoneId], {
        setup: "echo ready > ~/work/setup",
      });
      const created = yield* thread([], null, zoneId);
      const made = yield* (yield* Machines).create({ templateId, projectId: created.projectId });
      yield* arrived(made.id, "hot");
      const read = call("bash", { command: "cat ~/work/setup; echo why >&2; exit 3" });
      expect(resultOf(yield* say(created.id, read))).toMatchObject({ exitCode: 3 });
      const machines = yield* Machines;
      yield* machines.update(made.id, { wanted: "cold" });
      expect(yield* arrived(made.id, "cold")).toMatchObject({ problem: null });
      yield* machines.update(made.id, { wanted: "hot" });
      expect(yield* arrived(made.id, "hot")).toMatchObject({ problem: null });
      expect(resultOf(yield* say(created.id, call("bash", { command: "cat ~/work/setup" })))).toMatchObject({
        text: "ready",
      });
      yield* first.gone;
    }).pipe(Effect.provideServiceEffect(Servers, microsandboxServers)),
  );

  it.effect("runs the script on an environment, and knows which server has called by that", () =>
    Effect.gen(function* () {
      const [asked, connected] = [yield* Deferred.make<string>(), yield* Deferred.make<void>()];
      const origin = yield* serveHere(
        Effect.gen(function* () {
          const { url } = yield* HttpServerRequest.HttpServerRequest;
          yield* Deferred.succeed(asked, url);
          yield* Deferred.await(connected);
          return HttpServerResponse.text("echo installed");
        }),
      );
      const { id } = yield* environment((yield* zone).id);
      const adding = yield* Effect.forkChild((yield* serversOnEnvironments).add(id, origin, {}));
      const path = yield* Deferred.await(asked);
      expect(path).toMatch(/^\/link\/loft-microsandbox\/[\da-f]{32}$/);
      const program = yield* makeProgram(yield* makeFolderMachines({ ...(yield* folders()), missing: MISSING_IMAGE }));
      const first = yield* program.stay({ invitation: path.slice(path.lastIndexOf("/") + 1) });
      expect(yield* first.word).toBe("welcome");
      yield* Deferred.succeed(connected, undefined);
      const added = yield* Fiber.join(adding);
      expect(yield* (yield* microsandboxServers).list).toContainEqual(
        expect.objectContaining({ providerId: added.providerId, state: "Here" }),
      );
      yield* first.gone;
    }).pipe(Effect.scoped, Effect.provideServiceEffect(Servers, microsandboxServers)),
  );

  it.effect("has the last that the script printed if it fails, and what is wrong if it does not come", () =>
    Effect.gen(function* () {
      const origin = yield* serveHere(
        Effect.succeed(
          HttpServerResponse.text(
            'for i in $(seq 40); do echo line $i; done; echo "$LOFT_SANDBOXES" is full >&2; exit 3',
          ),
        ),
      );
      const { id, name } = yield* environment((yield* zone).id);
      const { add } = yield* serversOnEnvironments;
      const failed = yield* Effect.flip(add(id, origin, { sandboxes: "/tank/Kim's $HOME" }));
      expect(failed).toMatchObject({ _tag: "ScriptFailed", environment: name });
      const printed = "printed" in failed ? failed.printed : "";
      expect(printed).toContain("line 40");
      expect(printed).toContain("/tank/Kim's $HOME is full");
      expect(printed).not.toContain("line 1\n");
      expect(yield* Effect.flip(add(id, "http://127.0.0.1:1", {}))).toMatchObject({
        _tag: "ScriptFailed",
        printed: expect.stringContaining("curl: "),
      });
    }).pipe(Effect.scoped),
  );
});
