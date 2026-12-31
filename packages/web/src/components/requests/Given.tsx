import { saidInJson } from "@loft/client/requests/given";
import { showHidden } from "@loft/domain/hiddenText";
import type { Request } from "@loft/domain/Request";
import { useViewSet } from "@loft/plugin/client/view";
import { Collapsible } from "@loft/ui/Collapsible";
import type * as Schema from "effect/Schema";
import type { ReactNode } from "react";

interface GivenProps {
  readonly of: Pick<Request, "id">;
  readonly given: Readonly<Record<string, Schema.Json>>;
}

/** What a tool is called with. Each name is in sight, and what is long is cut by itself. */
export function Given({ of: { id }, given }: GivenProps) {
  const open = useViewSet("requests");
  return (
    <div className="@container/given">
      <Named label="Arguments" of={given}>
        {(value, name) => {
          const place = `${id} ${name}`;
          return (
            <Collapsible
              folded="8lh"
              expanded={open.has(place)}
              onToggle={() => {
                open.toggle(place);
              }}
            >
              <Value of={value} />
            </Collapsible>
          );
        }}
      </Named>
    </div>
  );
}

interface NamedProps {
  readonly label?: string;
  readonly of: Readonly<Record<string, Schema.Json>>;
  readonly children: (value: Schema.Json, name: string) => ReactNode;
}

const Named = ({ label, of, children }: NamedProps) => (
  <dl aria-label={label} className="grid gap-2">
    {Object.entries(of).map(([name, value]) => (
      <div key={name} className="grid gap-x-4 @md/given:grid-cols-[7rem_minmax(0,1fr)]">
        <dt className="wrap-anywhere text-muted-foreground">{showHidden(name)}</dt>
        <dd className="min-w-0">{children(value, name)}</dd>
      </div>
    ))}
  </dl>
);

function Value({ of }: { readonly of: Schema.Json }) {
  if (typeof of === "string") {
    return <p className="wrap-anywhere whitespace-pre-wrap select-text">{showHidden(saidInJson(of))}</p>;
  }
  if (typeof of !== "object" || of === null || Object.keys(of).length === 0) {
    return <p className="select-text">{JSON.stringify(of)}</p>;
  }
  return Array.isArray(of) ? (
    <ol className="list-decimal ps-5 marker:text-muted-foreground">
      {of.map((one: Schema.Json, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- they are never in another order
        <li key={index}>
          <Value of={one} />
        </li>
      ))}
    </ol>
  ) : (
    <div className="border-s-2 border-border ps-3">
      <Named of={of as Readonly<Record<string, Schema.Json>>}>{(value) => <Value of={value} />}</Named>
    </div>
  );
}
