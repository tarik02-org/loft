import type { StorageSettings } from "@loft/domain/Storage";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Bucket } from "../Bucket.ts";

const decode = Schema.decodeUnknownOption(Bucket);
export const bucketIn = (settings: StorageSettings): Bucket | undefined => Option.getOrUndefined(decode(settings));
