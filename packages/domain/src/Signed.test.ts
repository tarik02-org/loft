import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Zip from "effect/encoding/Zip";

import { signedPlugin, withSignature } from "./Signed.ts";

const SIGNATURE = "-----BEGIN SSH SIGNATURE-----\nU1NIU0lH\n-----END SSH SIGNATURE-----\n";

const zipOf = (text: string) =>
  Stream.make(Zip.file("plugin.json", new TextEncoder().encode(text))).pipe(
    Stream.pipeThroughChannel(Zip.encode()),
    Stream.mkUint8Array,
  );
const namesIn = (file: Uint8Array) =>
  Stream.make(file).pipe(
    Stream.pipeThroughChannel(Zip.decode()),
    Stream.mapEffect(({ header, body }) => Effect.as(Stream.runDrain(body), header.path)),
    Stream.runCollect,
  );

it.effect("puts a signature behind a plugin, which is a ZIP still, and gives back what was signed", () =>
  Effect.gen(function* () {
    const file = yield* zipOf("tides");
    const signed = withSignature(file, SIGNATURE);
    expect(signedPlugin(signed)).toEqual({ unsigned: file, signature: SIGNATURE });
    expect(yield* namesIn(signed)).toEqual(["plugin.json"]);
  }),
);

it.effect("takes nothing for a signature that only looks like one", () =>
  Effect.gen(function* () {
    const file = yield* zipOf(SIGNATURE);
    const signed = withSignature(file, SIGNATURE);
    const longer = new Uint8Array([...signed, 10]);
    const behind = new Uint8Array([...file, ...new TextEncoder().encode(SIGNATURE)]);
    for (const one of [file, longer, behind, new TextEncoder().encode(SIGNATURE), new Uint8Array()]) {
      expect(signedPlugin(one)).toEqual({ unsigned: one, signature: undefined });
    }
  }),
);
