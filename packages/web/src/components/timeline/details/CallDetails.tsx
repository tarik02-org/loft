import { cn } from "@loft/ui/utils";
import { answerOf } from "@loft/client/timeline/callTexts";
import { MONO } from "#/components/timeline/details/mono.ts";
import type { Call } from "@loft/client/timeline/callTexts";

/** What a call was given and what it answered, for a tool that has no details of its own. */
export function CallDetails({ content }: { readonly content: Call }) {
  const argumentsOf = Object.entries(content.call.arguments);
  const output = answerOf(content);
  return (
    <div className={cn("space-y-1.5", MONO)}>
      {argumentsOf.length > 0 && (
        <div className="text-foreground/85">
          {argumentsOf.map(([key, value]) => (
            <div key={key}>
              <span className="text-muted-foreground">{key} </span>
              <span data-find="">{typeof value === "string" ? value : JSON.stringify(value)}</span>
            </div>
          ))}
        </div>
      )}
      {output !== "" && (
        <pre data-find="" data-answer="" className={cn("max-h-80 overflow-auto text-muted-foreground", MONO)}>
          {output}
        </pre>
      )}
    </div>
  );
}
