import * as Schema from "effect/Schema";

/** Apart from what a template is, as settings name one, and a template has zones, which have settings. */
export const TemplateId = Schema.String.pipe(Schema.brand("TemplateId"));
export type TemplateId = typeof TemplateId.Type;
