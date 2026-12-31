import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { Appearance, AppearanceChange } from "./Theme.ts";

export class ThemeRpcs extends RpcGroup.make(
  Rpc.make("appearance", { success: Appearance }),
  /** Answers with all there is after it. In one, as a page that closes can send nothing after it has an answer. */
  Rpc.make("change", { payload: AppearanceChange.fields, success: Appearance }),
).prefix("themes.") {}
