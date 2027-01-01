import { showHidden } from "@loft/domain/hiddenText";
import { Badge } from "#/base/badge.tsx";
import { Highlighted } from "#/text/Highlighted.tsx";

type Said =
  | { readonly _tag: "Text"; readonly text: string }
  | { readonly _tag: "List"; readonly items: ReadonlyArray<string> }
  /** Anything else, as it is written. */
  | { readonly _tag: "Yaml"; readonly source: string };

interface FrontmatterTableProps {
  /** Each with its line in the file, counted from one. */
  readonly entries: ReadonlyArray<{ readonly key: string; readonly line: number; readonly value: Said }>;
}

/** One may be there twice. */
const keyed = (items: ReadonlyArray<string>) => items.map((item, at) => ({ key: `${at} ${item}`, item }));

function Value({ value }: { readonly value: Said }) {
  switch (value._tag) {
    case "Text":
      return <span className="whitespace-pre-wrap">{showHidden(value.text)}</span>;
    case "List":
      return (
        <span className="flex flex-wrap gap-1">
          {keyed(value.items).map(({ key, item }) => (
            <Badge
              key={key}
              variant="outline"
              className="h-auto max-w-full shrink py-0.5 font-normal wrap-anywhere whitespace-normal sm:h-auto"
            >
              {showHidden(item)}
            </Badge>
          ))}
        </span>
      );
    case "Yaml":
      return (
        <pre className="font-mono text-(length:--font-size-code,var(--text-xs)) leading-relaxed wrap-anywhere whitespace-pre-wrap">
          <Highlighted code={showHidden(value.source)} language="yaml" />
        </pre>
      );
  }
}

/** What a file says of itself, above its text. */
export const FrontmatterTable = ({ entries }: FrontmatterTableProps) => (
  <div data-find="" className="mb-6 overflow-x-auto overflow-y-hidden overscroll-x-contain rounded-lg border text-sm">
    <table className="w-full border-collapse">
      <tbody>
        {entries.map(({ key, line, value }) => (
          <tr key={key} data-anchor={line} className="not-last:border-b">
            <th
              scope="row"
              className="w-px border-e bg-muted/30 px-3 py-1.5 text-end align-top font-semibold sm:whitespace-nowrap"
            >
              {showHidden(key)}
            </th>
            <td className="px-3 py-1.5 align-top wrap-anywhere text-foreground/80">
              <Value value={value} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);
