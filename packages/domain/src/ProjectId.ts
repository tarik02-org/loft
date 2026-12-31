import * as Schema from "effect/Schema";

// In a module of its own, as a credential may belong to a project, and what a project has is reached with credentials.
export const ProjectId = Schema.String.pipe(Schema.brand("ProjectId"));
export type ProjectId = typeof ProjectId.Type;
