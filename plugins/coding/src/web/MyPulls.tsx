import type { ReactNode } from "react";

import { useLookAtMine, useMine } from "../client/coding.ts";
import { PULL_FACETS } from "../client/facets.ts";
import { pullGroup } from "../client/groups.ts";
import { standingOf } from "../client/pullStanding.ts";
import type { MyPull } from "../contract/Forge.ts";
import { MyList } from "./MyList.tsx";
import { lookOf } from "./presentation.tsx";

/** The open pull requests that a person has to do with, on all their accounts: first what waits for them. */
export function MyPulls({ title }: { readonly title: ReactNode }) {
  const { data, error } = useMine();
  useLookAtMine();
  return (
    <MyList<MyPull>
      title={title}
      data={data}
      error={error}
      needs="code"
      host="code host"
      of="pull"
      what="pull requests"
      sections={{ attention: "Needs you", active: "In progress", rest: "Others" }}
      groupOf={pullGroup}
      facets={PULL_FACETS}
      rowOf={(pull) => ({
        look: lookOf(pull.ref, pull.state),
        isPressing: pull.why === "asked",
        detail: pull.head ?? pull.author?.login,
        standing: standingOf(pull),
        stack: pull.stack,
      })}
    />
  );
}
