import type { ComputerRules } from "@loft/domain/Computer";
import { Button } from "@loft/ui/button";
import { Field, OneOf } from "@loft/ui/fields";
import { XIcon } from "lucide-react";
import { useState } from "react";

const NETWORKS = [
  { id: "off", name: "Off" },
  { id: "list", name: "Only these sites" },
  { id: "on", name: "On" },
] as const;

interface ComputerNetworkProps {
  readonly rules: Pick<ComputerRules, "network" | "sites">;
  readonly onChange: (change: Partial<Pick<ComputerRules, "network" | "sites">>) => void;
}

/** What agents reach from there. */
export function ComputerNetwork({ rules: { network, sites }, onChange }: ComputerNetworkProps) {
  const [site, setSite] = useState("");
  const addSite = () => {
    const name = site.trim();
    if (name !== "" && !sites.includes(name)) {
      onChange({ sites: [...sites, name] });
    }
    setSite("");
  };
  return (
    <section aria-label="Network" className="grid gap-2">
      <OneOf
        label="Network"
        options={NETWORKS}
        value={network}
        onChange={(next) => {
          onChange({ network: next });
        }}
      />
      {network === "on" && (
        <p className="text-xs text-muted-foreground">
          Agents can reach the whole internet, but not this computer or its network.
        </p>
      )}
      {network === "list" && (
        <>
          <ul aria-label="Sites" className="flex flex-wrap gap-1.5">
            {sites.map((one) => (
              <li key={one} className="flex items-center gap-1 rounded-sm bg-secondary ps-2 text-sm">
                {one}
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={`Remove ${one}`}
                  onClick={() => {
                    onChange({ sites: sites.filter((other) => other !== one) });
                  }}
                >
                  <XIcon />
                </Button>
              </li>
            ))}
          </ul>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              addSite();
            }}
          >
            <Field
              label="Add a site"
              hint="Use *.example.com for all its subdomains. Press Enter to add."
              placeholder="example.com"
              spellCheck={false}
              autoCapitalize="off"
              value={site}
              onChange={({ target }) => {
                setSite(target.value);
              }}
            />
          </form>
        </>
      )}
    </section>
  );
}
