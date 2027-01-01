import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { HostProblem } from "../Host.ts";
import { HostFiles } from "./HostFiles.ts";
import { HostStoreTest } from "./HostStoreTest.ts";
import { makeTus } from "./tus.ts";

const files = Layer.mock(HostFiles, {
  write: (_id, _path, from, bytes, onWritten) =>
    Stream.runForEach(bytes, (chunk) =>
      Effect.sync(() => {
        from += chunk.length;
        onWritten(from);
      }),
    ),
  replace: () => Effect.fail(new HostProblem({ detail: "chmod denied" })),
});

it.effect("resumes at the previous offset when the host refuses to replace the file", () =>
  Effect.gen(function* () {
    const tus = yield* makeTus();
    const headers = { "Tus-Resumable": "1.0.0" };
    const start = `http://localhost${tus.options.path}?id=host&path=/file&replaces=yes`;
    const created = yield* Effect.promise(() =>
      tus.handleWeb(
        new Request(start, {
          method: "POST",
          headers: { ...headers, "Upload-Length": "2" },
        }),
      ),
    );
    expect(created.status).toBe(201);
    const url = new URL(String(created.headers.get("Location")), start);
    const patch = (offset: string) =>
      Effect.promise(() =>
        tus.handleWeb(
          new Request(url, {
            method: "PATCH",
            headers: {
              ...headers,
              "Upload-Offset": offset,
              "Content-Type": "application/offset+octet-stream",
              "Content-Length": "1",
            },
            body: "a",
          }),
        ),
      );

    expect((yield* patch("0")).status).toBe(204);
    expect((yield* patch("1")).status).toBe(502);

    const head = yield* Effect.promise(() => tus.handleWeb(new Request(url, { method: "HEAD", headers })));
    expect(head.headers.get("Upload-Offset")).toBe("1");
  }).pipe(Effect.provide([HostStoreTest, files, SecureRandom.layerWebCrypto])),
);
