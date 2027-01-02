import { Disclosure, DisclosurePanel, DisclosureTrigger } from "@loft/ui/disclosure";
import { OneOf } from "@loft/ui/fields";
import { FoldChevron } from "@loft/ui/FoldChevron";
import { Command, CopyButton } from "@loft/ui/parts";
import { useState } from "react";

import { OPERATOR, READER, tokenCommand } from "../access.ts";

const ROLES = [
  { id: "loft-reader", name: "Read", manifest: READER, hint: "Agents find what is wrong, and change nothing." },
  {
    id: "loft-operator",
    name: "Read and change",
    manifest: OPERATOR,
    hint: "Agents can also change workloads and run commands. Loft asks you first, unless your permissions say otherwise.",
  },
] as const;

/** What one applies to a cluster to get a token for Loft. */
export function AccessForLoft({ isOpen: isOpenAtFirst }: { readonly isOpen: boolean }) {
  const [isOpen, setIsOpen] = useState(isOpenAtFirst);
  const [id, setId] = useState<(typeof ROLES)[number]["id"]>("loft-reader");
  const role = ROLES.find((one) => one.id === id) ?? ROLES[0];
  return (
    <Disclosure open={isOpen} onOpenChange={setIsOpen}>
      <div className="min-w-0 rounded-lg border">
        <DisclosureTrigger className="flex min-h-9 w-full items-center gap-2 px-3 text-start text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11">
          <span className="flex-1">Access for Loft</span>
          <FoldChevron isOpen={isOpen} className="size-3 shrink-0" />
        </DisclosureTrigger>
        <DisclosurePanel>
          <div className="grid grid-cols-1 gap-4 border-t p-3">
            <OneOf label="Agents can" hint={role.hint} options={ROLES} value={id} onChange={setId} />
            <div className="grid grid-cols-1 gap-1.5 text-sm">
              <p>1. Apply this manifest to the cluster. Reading Secrets isn't in it.</p>
              <div className="flex items-start gap-1 rounded-lg border bg-code ps-3 pe-1.5">
                <pre
                  // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- it scrolls, also by keys
                  tabIndex={0}
                  aria-label="Manifest"
                  className="max-h-48 min-w-0 flex-1 overflow-auto py-2 font-mono text-xs select-text"
                >
                  {role.manifest}
                </pre>
                <div className="py-1.5">
                  <CopyButton text={role.manifest} label="Copy the manifest" size="icon-xs" />
                </div>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-1.5 text-sm">
              <p>2. Print its token, and enter it above.</p>
              <Command text={tokenCommand(id)} label="Copy the command" />
            </div>
          </div>
        </DisclosurePanel>
      </div>
    </Disclosure>
  );
}
