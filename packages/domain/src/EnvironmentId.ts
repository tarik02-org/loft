import * as Schema from "effect/Schema";

// In a module of its own, as sites of credentials name environments, and those are reached with credentials.
export const EnvironmentId = Schema.String.pipe(Schema.brand("EnvironmentId"));
export type EnvironmentId = typeof EnvironmentId.Type;
