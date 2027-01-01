import { LicenseRpcs } from "@loft/domain/LicenseRpcs";
import { Notices, NOTICES_FILE, joined } from "@loft/domain/Licenses";
import { NotFound } from "@loft/domain/error";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { ServerUrl } from "../site/serverUrl.ts";
import { SignedIn } from "./SignedIn.ts";
import { Plugins } from "../plugins/Plugins.ts";

const decodeNotices = Schema.decodeEffect(Notices);

/** The terms of Loft, and of what others made that comes along with it. They are read whenever somebody asks. */
export const licenseRpcs = LicenseRpcs.middleware(SignedIn).toLayer(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const plugins = yield* Plugins;
    const baseUrl = (yield* ServerUrl) ?? import.meta.url;
    const isSource = import.meta.url.endsWith(".ts");
    const loft = yield* Effect.orDie(path.fromFileUrl(new URL(isSource ? "../../../../" : "../", baseUrl)));
    const all = Effect.gen(function* () {
      const file = path.join(loft, NOTICES_FILE);
      // A checkout has only what no build notes.
      const own = yield* Effect.orDie(Effect.flatMap(fs.readFileString(file), decodeNotices));
      return joined([...own, ...(yield* plugins.notices)]);
    });
    return LicenseRpcs.of({
      "licenses.list": Effect.fnUntraced(function* () {
        return {
          loft: yield* Effect.orDie(fs.readFileString(path.join(loft, "LICENSE"))),
          others: (yield* all).map(({ name, version, license }) => ({ name, version, license })),
        };
      }),
      "licenses.read": Effect.fnUntraced(function* ({ name, version }) {
        const found = (yield* all).find((one) => one.name === name && one.version === version);
        return found ?? (yield* new NotFound({ entity: "License", id: name }));
      }),
    });
  }),
);
