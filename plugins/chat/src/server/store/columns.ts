import { rows } from "@loft/database/Store";
import { timeOf } from "@loft/database/time";
import type { ChatMessage } from "effect/chat/ChatMessage";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

// What several of the tables are written and read with.

export const asIds = rows(Schema.Struct({ id: Schema.String }));
export const asTimes = rows(Schema.Struct({ at: Schema.Finite }));

/** When somebody wrote it, by the word of the service. */
export const saidAt = ({ timestamp }: ChatMessage) => timeOf(DateTime.toEpochMillis(timestamp));
