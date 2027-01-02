import type { Environment } from "@loft/domain/Environment";
import { EnvironmentId } from "@loft/domain/Environment";
import { NO_ZONE } from "@loft/domain/Zones";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { DataDirectory } from "../site/DataDirectory.ts";
import { EnvironmentConnections } from "./EnvironmentConnections.ts";
import { FileFailed } from "./EnvironmentFiles.ts";
import { EnvironmentPrograms } from "./EnvironmentPrograms.ts";
import { LocalSandbox, localSandboxArgs } from "./LocalSandbox.ts";
import { LocalSandboxLive } from "./LocalSandboxLive.ts";
import { SupportProgramsLive } from "./SupportProgramsLive.ts";
import { ReleaseAddress } from "../updates/ReleaseAddress.ts";
import { ProgramFiles, ProgramFilesLive } from "./ProgramFiles.ts";
import { makePrograms } from "../../test/support/kits/programLoftHere.ts";

const LOCAL: Environment = {
  id: EnvironmentId.make("00000000-0000-4000-8000-000000000010"),
  name: "local",
  target: { _tag: "Local" },
  zones: NO_ZONE,
};

const filesIn = (folder: string) =>
  ProgramFiles.pipe(
    Effect.provide(
      ProgramFilesLive.pipe(
        Layer.provide(SupportProgramsLive),
        Layer.provide([
          Layer.succeed(DataDirectory, { path: `${folder}/data` }),
          Layer.succeed(ReleaseAddress, { now: Effect.undefined }),
          NodeServices.layer,
          NodeCrypto.layer,
          ConfigProvider.layer(ConfigProvider.fromUnknown({ LOFT_LINK_DIR: folder })),
        ]),
      ),
    ),
  );

interface World {
  readonly program?: string | null;
  readonly os?: string;
  readonly home?: string;
  readonly dataDir?: string;
  readonly serviceDir?: string | null;
  readonly checks: ReadonlyArray<{ readonly exitCode: number; readonly error?: string } | "missing">;
}

const makeWorld = ({
  program = "/opt/loft/link/loft-cli-macos-arm64",
  os = "macos",
  home = "/Users/kim",
  dataDir = "/Users/kim/Library/Application Support/Loft/data",
  serviceDir = "/Users/kim/Library/Application Support/Loft",
  checks,
}: World) => {
  const checkedArgvs: Array<ReadonlyArray<string>> = [];
  const config = ConfigProvider.layer(
    ConfigProvider.fromUnknown(serviceDir === null ? {} : { LOFT_SERVICE_DIR: serviceDir }),
  );
  const envLayer = LocalSandboxLive.pipe(
    Layer.provide([
      NodeServices.layer,
      config,
      Layer.succeed(DataDirectory, { path: dataDir }),
      Layer.mock(ProgramFiles, {
        local: () => Effect.succeed(program ?? undefined),
      }),
      Layer.mock(EnvironmentConnections, {
        status: () => Effect.succeed({ home, os, arch: "aarch64" }),
      }),
      Layer.mock(EnvironmentPrograms, {
        print: (_env, argv) => {
          const next = checks[checkedArgvs.length] ?? checks.at(-1) ?? { exitCode: 1, error: "unexpected" };
          checkedArgvs.push(argv);
          if (next === "missing") {
            return Effect.fail(new FileFailed({ message: "loft did not run: ENOENT" }));
          }
          return Effect.succeed({ exitCode: next.exitCode, text: "", isCut: false, error: next.error ?? "" });
        },
      }),
    ]),
  );
  return { envLayer, checkedArgvs };
};

layer(NodeServices.layer)("localSandboxArgs", (it) => {
  it.effect("builds deduplicated sorted arguments for Unix and omits --home-secrets on Windows", () =>
    Effect.sync(() => {
      expect(
        localSandboxArgs({
          program: "/bin/loft",
          os: "macos",
          readOnly: false,
          write: ["/w/b", "/w/a", "/w/a"],
          read: ["/Users/kim"],
          deny: ["/data", "/service"],
          cwd: "/w/a",
          tmp: "/tmp/loft-local",
        }),
      ).toEqual([
        "/bin/loft",
        "sandbox",
        "run",
        "--home-secrets",
        "--write",
        "/w/a",
        "--write",
        "/w/b",
        "--read",
        "/Users/kim",
        "--deny",
        "/data",
        "--deny",
        "/service",
        "--cwd",
        "/w/a",
        "--tmp",
        "/tmp/loft-local",
        "--",
      ]);

      expect(
        localSandboxArgs({
          program: "C:\\loft\\loft.exe",
          os: "windows",
          readOnly: true,
          write: ["C:\\work\\app"],
          read: [],
          deny: ["C:\\Users\\kim\\AppData\\Local\\Loft"],
          cwd: "C:\\work\\app",
          tmp: "C:\\Temp\\ignored-in-ro",
        }),
      ).toEqual([
        "C:\\loft\\loft.exe",
        "sandbox",
        "run",
        "--read-only",
        "--write",
        "C:\\work\\app",
        "--deny",
        "C:\\Users\\kim\\AppData\\Local\\Loft",
        "--cwd",
        "C:\\work\\app",
        "--",
      ]);
    }),
  );
});

layer(NodeServices.layer)("LocalSandboxLive", (it) => {
  it.effect("verifies the platform sandbox once, expands ~, and builds scoped and read-only commands", () =>
    Effect.gen(function* () {
      const { envLayer, checkedArgvs } = makeWorld({ checks: [{ exitCode: 0 }] });
      const results = yield* Effect.gen(function* () {
        const sandbox = yield* LocalSandbox;
        const scoped = yield* sandbox.command(LOCAL, {
          readOnly: false,
          folders: ["~/work/app"],
          cwd: "~/work/app",
        });
        const readOnly = yield* sandbox.command(LOCAL, {
          readOnly: true,
          folders: ["~/work/app"],
          cwd: "~",
        });
        return { isLocalMode: sandbox.isLocalMode, scoped, readOnly };
      }).pipe(Effect.provide(envLayer));

      expect(results.isLocalMode).toBe(true);
      expect(checkedArgvs).toEqual([["/opt/loft/link/loft-cli-macos-arm64", "sandbox", "check"]]);
      expect(results.scoped._tag).toBe("Ready");
      if (results.scoped._tag === "Ready") {
        expect(results.scoped.argv).toContain("--home-secrets");
        expect(results.scoped.argv).toContain("/Users/kim/work/app");
        expect(results.scoped.argv).toContain("--read");
        expect(results.scoped.argv).toContain("/Users/kim");
        expect(results.scoped.argv).toContain("--deny");
        expect(results.scoped.argv).toContain("/Users/kim/Library/Application Support/Loft/data");
        expect(results.scoped.argv).toContain("--tmp");
        expect(results.scoped.argv).not.toContain("--read-only");
      }
      expect(results.readOnly._tag).toBe("Ready");
      if (results.readOnly._tag === "Ready") {
        expect(results.readOnly.argv).toContain("--read-only");
        expect(results.readOnly.argv).not.toContain("--tmp");
        expect(results.readOnly.argv).toContain("/Users/kim");
      }
    }),
  );

  it.effect("omits home read and --home-secrets on Windows", () =>
    Effect.gen(function* () {
      const { envLayer } = makeWorld({
        program: "C:\\loft\\loft-cli-windows-x64.exe",
        os: "windows",
        home: "C:\\Users\\kim",
        dataDir: "C:\\Users\\kim\\AppData\\Local\\Loft\\data",
        serviceDir: "C:\\Users\\kim\\AppData\\Local\\Loft",
        checks: [{ exitCode: 0 }],
      });
      const outcome = yield* Effect.flatMap(LocalSandbox, (sandbox) =>
        sandbox.command(LOCAL, { readOnly: false, folders: ["C:\\work\\app"], cwd: "C:\\work\\app" }),
      ).pipe(Effect.provide(envLayer));

      expect(outcome._tag).toBe("Ready");
      if (outcome._tag === "Ready") {
        expect(outcome.argv).not.toContain("--home-secrets");
        expect(outcome.argv).not.toContain("--read");
        expect(outcome.argv).toContain("C:\\work\\app");
      }
    }),
  );

  it.effect("reports platform prerequisite failures cleanly and re-checks on later commands", () =>
    Effect.gen(function* () {
      const { envLayer, checkedArgvs } = makeWorld({
        serviceDir: null,
        checks: [
          { exitCode: 1, error: "error: Install bubblewrap first. Loft Link needs it to run agents in a sandbox\n" },
          { exitCode: 0 },
        ],
      });
      const results = yield* Effect.gen(function* () {
        const sandbox = yield* LocalSandbox;
        const first = yield* sandbox.command(LOCAL, { readOnly: true, folders: ["/w/app"] });
        const second = yield* sandbox.command(LOCAL, { readOnly: true, folders: ["/w/app"] });
        return { isLocalMode: sandbox.isLocalMode, first, second };
      }).pipe(Effect.provide(envLayer));

      expect(results.isLocalMode).toBe(false);
      expect(checkedArgvs).toHaveLength(2);
      expect(results.first).toEqual({
        _tag: "Unavailable",
        reason: "Install bubblewrap first. Loft Link needs it to run agents in a sandbox",
        canTryBubblewrap: false,
      });
      expect(results.second._tag).toBe("Ready");
    }),
  );

  it.effect("offers the bubblewrap fallback only on Linux", () =>
    Effect.gen(function* () {
      for (const os of ["linux", "macos", "windows"]) {
        const { envLayer } = makeWorld({ os, program: null, checks: [] });
        const outcome = yield* Effect.flatMap(LocalSandbox, (sandbox) =>
          sandbox.command(LOCAL, { readOnly: true, folders: [] }),
        ).pipe(Effect.provide(envLayer));
        expect(outcome).toEqual({
          _tag: "Unavailable",
          reason: "the sandbox runner (loft) is not available in this build",
          canTryBubblewrap: os === "linux",
        });
      }
    }),
  );

  it.effect("selects and prepares programs for the environment, not the test host", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const folder = yield* fs.makeTempDirectoryScoped();
      const files = yield* filesIn(folder);
      for (const [system, name] of [
        ["macos", "loft-cli-macos-arm64"],
        ["linux", "loft-cli-linux-arm64"],
        ["windows", "loft-cli-windows-x64.exe"],
      ] as const) {
        const file = `${folder}/${name}`;
        yield* fs.writeFileString(file, "program", { mode: 0o644 });
        expect(yield* files.local("loft", { system, arch: "aarch64" })).toBe(file);
        expect((yield* fs.stat(file)).mode & 0o111).toBe(system === "windows" ? 0 : 0o111);
      }
    }),
  );

  it.effect("resolves the compiled loft binary through ProgramFiles and runs sandbox end-to-end when available", () =>
    Effect.gen(function* () {
      const { folder, isStandIn } = yield* makePrograms;
      if (isStandIn) {
        return;
      }
      const fs = yield* FileSystem.FileSystem;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const files = yield* filesIn(folder);
      const program = yield* files.local("loft", { system: "linux", arch: "aarch64" });
      expect(program).toBeDefined();
      if (program === undefined) {
        return;
      }
      const checkCode = yield* spawner.exitCode(ChildProcess.make(program, ["sandbox", "check"], { extendEnv: true }));
      if (checkCode !== 0) {
        // On provisioned Linux CI runners with bubblewrap installed, `loft sandbox check` must pass.
        expect(yield* Config.Boolean("CI").pipe(Config.withDefault(false))).toBe(false);
        return;
      }
      const top = yield* fs.makeTempDirectoryScoped({ prefix: "loft-local-sandbox-e2e-" });
      const work = `${top}/work`;
      const outside = `${top}/outside`;
      const secret = `${top}/data`;
      yield* Effect.forEach([work, outside, secret], (dir) => fs.makeDirectory(dir));
      yield* fs.writeFileString(`${work}/file.txt`, "before\n");
      yield* fs.writeFileString(`${secret}/secrets.key`, "SUPER_SECRET\n");

      const scopedArgs = localSandboxArgs({
        program,
        os: "linux",
        readOnly: false,
        write: [work],
        read: [top],
        deny: [secret],
        cwd: work,
      });
      const [bin = "", ...args] = scopedArgs;
      const scopedCode = yield* spawner.exitCode(
        ChildProcess.make(
          bin,
          [
            ...args,
            "sh",
            "-c",
            `echo after > ${work}/created.txt && ! (echo nope > ${outside}/nope.txt 2>/dev/null) && ! cat ${secret}/secrets.key 2>/dev/null`,
          ],
          { cwd: work, extendEnv: true },
        ),
      );
      expect(scopedCode).toBe(0);
      expect(yield* fs.readFileString(`${work}/created.txt`)).toBe("after\n");
      expect(yield* fs.exists(`${outside}/nope.txt`)).toBe(false);

      const roArgs = localSandboxArgs({
        program,
        os: "linux",
        readOnly: true,
        write: [work],
        read: [top],
        deny: [secret],
        cwd: work,
      });
      const [roBin = "", ...roRest] = roArgs;
      const roOutput = yield* spawner.string(
        ChildProcess.make(
          roBin,
          [...roRest, "sh", "-c", `cat ${work}/file.txt && (echo mutated > ${work}/file.txt 2>/dev/null || true)`],
          { cwd: work, extendEnv: true },
        ),
      );
      expect(roOutput).toBe("before\n");
      expect(yield* fs.readFileString(`${work}/file.txt`)).toBe("before\n");
    }),
  );
});
