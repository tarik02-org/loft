import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Zip from "effect/encoding/Zip";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { expect, it } from "@effect/vitest";

import * as Binaries from "./Binaries.ts";

it.live("makes an archive of each binary, with a program in it, and has the bundle beside them", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const folder = yield* fs.makeTempDirectoryScoped();
    const out = `${folder}/out`;
    yield* Effect.forEach(["binaries", "binary", "loft"], (name) => fs.makeDirectory(`${folder}/${name}`));
    yield* fs.writeFileString(`${folder}/binaries/loft-linux-x64`, "#!/bin/sh\necho from x64\n");
    yield* fs.writeFileString(`${folder}/binaries/loft-linux-arm64`, "#!/bin/sh\necho from arm64\n");

    yield* fs.writeFileString(`${folder}/binaries/loft-win-x64.exe`, "for Windows");

    yield* fs.writeFileString(`${folder}/loft/LICENSE`, "By Loft");
    yield* fs.writeFileString(`${folder}/loft/THIRD_PARTY_NOTICES.md`, "By others");
    const about = { version: "0.2.0-nightly.20261226.c0ffee1", built: "2026-12-26T20:20:55.000Z" };
    yield* fs.writeFileString(`${folder}/loft/about.json`, JSON.stringify(about));
    yield* fs.writeFileString(`${folder}/binary/bundle.zip`, "all that runs Loft");

    yield* Binaries.archiveBundle(folder, out);
    yield* Binaries.archiveBinaries(folder, out);

    expect((yield* fs.readDirectory(out)).toSorted()).toEqual(
      [
        "bundle.json",
        "loft-server-linux-aarch64.tar.gz",
        "loft-server-linux-x86_64.tar.gz",
        "loft-server-windows-x64.zip",
        "loft-update-0.2.0-nightly.20261226.c0ffee1.zip",
      ].toSorted(),
    );
    const says = (command: string) => spawner.string(ChildProcess.make("sh", ["-c", command], { cwd: out }));
    const { sha256, ...bundle } = JSON.parse(yield* fs.readFileString(`${out}/bundle.json`));
    expect(bundle).toEqual({ ...about, file: "loft-update-0.2.0-nightly.20261226.c0ffee1.zip" });
    expect(yield* says(`sha256sum ${bundle.file}`)).toBe(`${sha256}  ${bundle.file}\n`);
    expect(yield* says("tar -xzf loft-server-linux-x86_64.tar.gz && ./loft")).toBe("from x64\n");
    expect(yield* says("cat LICENSE THIRD_PARTY_NOTICES.md")).toBe("By LoftBy others");
    const inZip = yield* fs.stream(`${out}/loft-server-windows-x64.zip`).pipe(
      Stream.pipeThroughChannel(Zip.decode()),
      Stream.mapEffect(({ header, body }) =>
        Effect.map(Stream.mkUint8Array(body), (bytes) => [header.path, new TextDecoder().decode(bytes)]),
      ),
      Stream.runCollect,
    );
    expect(inZip).toEqual([
      ["loft.exe", "for Windows"],
      ["LICENSE", "By Loft"],
      ["THIRD_PARTY_NOTICES.md", "By others"],
    ]);
    yield* Binaries.takeWindowsBinary(out, `${folder}/taken`);
    expect(yield* fs.readFileString(`${folder}/taken/binaries/loft-win-x64.exe`)).toBe("for Windows");
  }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer))),
);

it.live("makes the same archive of the documentation in a bundle, whoever unpacked that and when", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const folder = yield* fs.makeTempDirectoryScoped();
    const made = yield* Effect.forEach(["one", "two"], (dist) =>
      Effect.gen(function* () {
        const docs = `${folder}/${dist}/loft/web/docs`;
        yield* fs.makeDirectory(`${docs}/guide`, { recursive: true });
        yield* fs.writeFileString(`${docs}/index.html`, "All pages");
        yield* fs.writeFileString(`${docs}/guide/tides.md`, "# Tides", { mode: dist === "one" ? 0o600 : 0o664 });
        yield* fs.utimes(`${docs}/index.html`, 1, dist === "one" ? 1 : 2);
        yield* Binaries.archiveDocs(`${folder}/${dist}`, `${folder}/${dist}/out`);
        return yield* fs.readFile(`${folder}/${dist}/out/loft-docs.tar.gz`);
      }),
    );
    expect(made[0]).toEqual(made[1]);
    const read = ChildProcess.make("sh", ["-c", "tar -xzf loft-docs.tar.gz && cat index.html guide/tides.md"], {
      cwd: `${folder}/one/out`,
    });
    expect(yield* spawner.string(read)).toBe("All pages# Tides");
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
