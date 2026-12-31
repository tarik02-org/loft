import type { ReactNode } from "react";

import { useLookAtMine, useMine } from "../client/coding.ts";
import { PULL_FACETS } from "../client/facets.ts";
import { standingOf } from "../client/pullStanding.ts";
import type { MyPull } from "../contract/Forge.ts";
import { MyList } from "./MyList.tsx";
import { lookOf } from "./presentation.tsx";

const SECTIONS = [
  { why: "asked", title: "Waiting for you" },
  { why: "own", title: "Yours" },
  { why: "other", title: "Others" },
] as const satisfies ReadonlyArray<{ readonly why: MyPull["why"]; readonly title: string }>;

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
      sections={SECTIONS}
      facets={PULL_FACETS}
      rowOf={(pull) => ({
        look: lookOf(pull.ref, pull.state),
        isPressing: pull.why === "asked",
        detail: pull.head ?? pull.author?.login,
        standing: standingOf(pull),
      })}
    />
  );
}
