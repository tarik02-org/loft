import type { ProjectId } from "@loft/domain/Project";
import { Opening } from "@loft/plugin/Opening";
import type * as Schema from "effect/Schema";
import type { ComponentType } from "react";

export interface SourceFieldsProps {
  /** Whose threads are to work on what comes in: it is looked at with what they may use. */
  readonly projectId: ProjectId;
  /** What was said before, as the source keeps it. */
  readonly wanted: Schema.Json | undefined;
  /** To be called with each change, with nothing while too little is said to look at anything. */
  readonly onChange: (wanted: Schema.Json | undefined) => void;
}

/** How a person says what a source looks at. */
export interface SourceForm {
  /** That of the source. */
  readonly id: string;
  /** Among the times at which an automation can run: `On a search result`. */
  readonly name: string;
  readonly Fields: ComponentType<SourceFieldsProps>;
}

/** Where plugins add the fields for their sources, in the layer of their `web/`. */
export class SourceForms extends Opening<SourceForms, SourceForm>()("automation/SourceForms") {}
