import { ask } from "@loft/database/Store";
import type { Environment } from "@loft/domain/Environment";
import * as Effect from "effect/Effect";

import { ComputerStore } from "../environments/ComputerStore.ts";
import type { ComputerRecord } from "../environments/ComputerStore.ts";

/** What agents see of people's own computers; nothing if there are none. */
export const tellComputers = (
  environments: ReadonlyArray<Pick<Environment, "id" | "name">>,
  computers: ReadonlyArray<Pick<ComputerRecord, "environmentId" | "rules">>,
): string => {
  const lines = environments.flatMap(({ id, name }) => {
    const rules = computers.find(({ environmentId }) => environmentId === id)?.rules ?? null;
    if (rules === null) {
      return [];
    }
    const of = (access: "write" | "read" | "none") =>
      rules.folders.flatMap((folder) => (folder.access === access ? [`\`${folder.path}\``] : [])).join(", ");
    const [write, read, none] = [of("write"), of("read"), of("none")];
    const said = [
      ...(write === "" ? [] : [`read and write ${write}`]),
      ...(read === "" ? [] : [`only read ${read}`]),
      ...(none === "" ? [] : [`no access to ${none}`]),
    ];
    return [`- ${name}: ${said.length === 0 ? "no folder yet" : said.join("; ")}`];
  });
  return lines.length === 0
    ? ""
    : [
        "# People's own computers",
        "",
        "The person chose what you can access there, and the narrowest folder that holds a path counts. Everything else is blocked, for you and for every command. That isn't a fault to look into: ask if you need it.",
        "",
        ...lines,
      ].join("\n");
};

/** Asks for them only where one is attached. */
export const describeComputers = Effect.fnUntraced(function* (environments: ReadonlyArray<Environment>) {
  const own = environments.filter(({ target }) => target._tag === "Computer");
  return own.length === 0 ? "" : tellComputers(own, yield* ask((yield* ComputerStore).present));
});
