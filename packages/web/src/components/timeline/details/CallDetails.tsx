import { answerOf, readable } from "@loft/client/timeline/callTexts";
import type { Call } from "@loft/client/timeline/callTexts";
import { showHidden } from "@loft/domain/hiddenText";
import { Badge } from "@loft/ui/badge";
import { Highlighted } from "@loft/ui/Highlighted";
import { cn } from "@loft/ui/utils";
import type * as Schema from "effect/Schema";

const INTERNAL_ARGUMENTS = new Set(["toolSummary"]);

const isEmptyValue = (value: Schema.Json | undefined): boolean =>
  value === undefined ||
  value === null ||
  value === "" ||
  (Array.isArray(value) && value.length === 0) ||
  (typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === 0);

const isPrimitive = (value: Schema.Json): value is string | number | boolean =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean";

const isPrimitiveArray = (value: Schema.Json): value is ReadonlyArray<string | number | boolean> =>
  Array.isArray(value) && value.length > 0 && value.every(isPrimitive);

const isBlockValue = (value: Schema.Json): boolean =>
  (typeof value === "string" && value.includes("\n")) ||
  (typeof value === "object" && value !== null && !isPrimitiveArray(value));

function keyedPrimitives(items: ReadonlyArray<string | number | boolean>) {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const text = String(item);
    const nth = seen.get(text) ?? 0;
    seen.set(text, nth + 1);
    return { key: nth === 0 ? text : `${text}#${nth}`, text };
  });
}

/** Omits empty and internal fields, while keeping meaningful `false` and `0`. */
export const visibleArguments = (
  entries: ReadonlyArray<readonly [name: string, value: Schema.Json]>,
): ReadonlyArray<readonly [name: string, value: Schema.Json]> =>
  entries.filter(([key, value]) => !INTERNAL_ARGUMENTS.has(key) && !isEmptyValue(value));

/** Key/value grid for tool call inputs, with compact chips for primitive arrays and formatted nested JSON. */
export function CallArguments({
  input,
  hasAbove,
}: {
  readonly input: ReadonlyArray<readonly [name: string, value: Schema.Json]>;
  readonly hasAbove: boolean;
}) {
  if (input.length === 0) {
    return null;
  }
  return (
    <dl
      aria-label="Arguments"
      className={cn(
        "grid max-h-80 grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-3 gap-y-1.5 overflow-y-auto overscroll-y-contain px-3 py-2 font-mono",
        hasAbove && "border-t border-border",
      )}
    >
      {input.map(([key, value]) =>
        isBlockValue(value) ? (
          <div key={key} className="col-span-2 min-w-0 space-y-1">
            <dt className="wrap-anywhere text-muted-foreground">{showHidden(key)}</dt>
            <dd
              data-find=""
              className="max-h-48 overflow-auto overscroll-y-contain rounded-sm border border-border/60 bg-background/50 px-2 py-1 wrap-anywhere whitespace-pre-wrap text-foreground/90"
            >
              {typeof value === "string" ? (
                showHidden(value)
              ) : (
                <Highlighted code={showHidden(JSON.stringify(value, null, 2))} language="json" />
              )}
            </dd>
          </div>
        ) : (
          <div key={key} className="contents">
            <dt className="max-w-36 wrap-anywhere text-muted-foreground sm:max-w-48">{showHidden(key)}</dt>
            <dd data-find="" className="min-w-0 wrap-anywhere whitespace-pre-wrap text-foreground/90">
              {typeof value === "boolean" ? (
                <Badge variant="secondary" size="sm" className="h-auto py-0.5 font-mono sm:h-auto">
                  {String(value)}
                </Badge>
              ) : typeof value === "number" ? (
                <span className="tabular-nums">{value}</span>
              ) : typeof value === "string" ? (
                showHidden(value)
              ) : isPrimitiveArray(value) ? (
                <span className="flex flex-wrap gap-1">
                  {keyedPrimitives(value).map(({ key: itemKey, text }) => (
                    <Badge
                      key={itemKey}
                      variant="secondary"
                      size="sm"
                      className="h-auto max-w-full py-0.5 font-mono wrap-anywhere whitespace-normal sm:h-auto"
                    >
                      {showHidden(text)}
                    </Badge>
                  ))}
                </span>
              ) : (
                <Highlighted code={showHidden(JSON.stringify(value, null, 2))} language="json" />
              )}
            </dd>
          </div>
        ),
      )}
    </dl>
  );
}

/** Tool output section: pretty-prints and highlights valid JSON objects/arrays, keeps plain text clean monospace. */
export function CallAnswer({
  output,
  isError,
  hasAbove,
}: {
  readonly output: string;
  readonly isError: boolean;
  readonly hasAbove: boolean;
}) {
  const answer = readable(output);
  if (answer.text === "") {
    return null;
  }
  const text = showHidden(answer.text);
  return (
    <section
      aria-label="Answer"
      data-find=""
      data-answer=""
      className={cn(
        "max-h-80 overflow-auto overscroll-y-contain px-3 py-2 font-mono wrap-anywhere whitespace-pre-wrap",
        hasAbove && "border-t border-border",
        isError ? "text-destructive" : "text-foreground/85",
      )}
    >
      {answer.language === "json" ? <Highlighted code={text} language="json" /> : text}
    </section>
  );
}

/** What a call was given and what it answered, for a tool that has no details of its own. */
export function CallDetails({ content }: { readonly content: Call }) {
  const input = visibleArguments(Object.entries(content.call.arguments));
  const output = answerOf(content);
  if (input.length === 0 && output === "") {
    return null;
  }
  const isError = content.result?.isError === true && content.result.stopped !== true;
  return (
    <div className="my-1 overflow-hidden rounded-lg border border-border bg-code text-(length:--font-size-code,var(--text-xs)) select-text">
      <CallArguments input={input} hasAbove={false} />
      <CallAnswer output={output} isError={isError} hasAbove={input.length > 0} />
    </div>
  );
}
