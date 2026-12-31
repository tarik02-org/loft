import type { AskingProgram } from "@loft/domain/Auth";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { NO_LIMITS_YET, limitsOf } from "@loft/client/programs/accessLimits";
import { client, run } from "@loft/client/connection/client";
import { LimitsFields } from "#/components/programs/LimitsFields.tsx";
import { LIFETIMES } from "@loft/client/programs/lifetimes";
import type { Lifetime } from "@loft/client/programs/lifetimes";
import { leadsTo } from "@loft/client/programs/programs";
import { Button } from "@loft/ui/button";
import { Field, OneOf, text } from "@loft/ui/fields";
import { Note } from "@loft/ui/notes";
import { endPlan } from "#/start/endPlan.ts";

/** Where a program outside has the browser go that wants to sign in: `AGREE_PATH` of the server. */
export const isProgramPage = () => window.location.pathname === "/authorize";

/** On which a person lets a program in, and says what it reaches. Nothing that the program says of itself is taken for true. */
export function ProgramPage() {
  const query = window.location.search.slice(1);
  const { data: program, error } = useQuery({
    queryKey: ["program", query],
    queryFn: () => run(client.programs.look({ payload: { query } })),
    retry: false,
  });
  useEffect(endPlan, []);
  return (
    <main className="grid min-h-svh place-items-center bg-background p-4 text-foreground">
      <div className="grid w-full max-w-md gap-5 py-8">
        {/* It is asked again as somebody comes back to the page, and what they have begun still counts. */}
        {error !== null && program === undefined && (
          <>
            <h1 className="text-xl font-semibold tracking-tight">This app can't sign in</h1>
            <p role="alert" className="text-sm">
              {error.message}
            </p>
          </>
        )}
        {program !== undefined && <Agreeing query={query} program={program} />}
      </div>
    </main>
  );
}

interface AgreeingProps {
  readonly query: string;
  readonly program: AskingProgram;
}

const leave = (address: string) => {
  window.location.assign(address);
};

function Agreeing({ query, program }: AgreeingProps) {
  const { name, leadsTo: address, isOwn } = program;
  const [draft, setDraft] = useState(NO_LIMITS_YET);
  const [lifetime, setLifetime] = useState<Lifetime["id"]>("90");
  const { place, kind } = leadsTo(address);
  const agree = useMutation({
    mutationFn: (form: FormData) => {
      const days = isOwn || lifetime === "never" ? null : Number(lifetime);
      const limits = isOwn ? null : limitsOf(draft);
      return run(client.programs.agree({ payload: { query, name: text(form, "name"), limits, days } }));
    },
    onSuccess: leave,
  });
  // Once it goes, nothing here is to be pressed again.
  const isDone = agree.isPending || agree.isSuccess;
  return (
    <form
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!isDone) {
          agree.mutate(new FormData(event.currentTarget));
        }
      }}
    >
      <h1 className="text-xl font-semibold tracking-tight">
        {isOwn ? "Let this computer act for you in Loft?" : "Give an app access to Loft?"}
      </h1>
      <dl className="grid gap-1 rounded-xl border border-border/60 bg-card px-4 py-3 text-sm">
        <dt className="text-muted-foreground">Access goes to</dt>
        <dd className="text-base font-semibold wrap-anywhere">{place}</dd>
        <dd className="font-mono text-xs wrap-anywhere text-muted-foreground">{address}</dd>
        {name !== "" && (
          <>
            <dt className="mt-2 text-muted-foreground">It calls itself (not verified)</dt>
            <dd className="font-mono text-xs wrap-anywhere">{name}</dd>
          </>
        )}
      </dl>
      <Note tone={kind === "here" ? "quiet" : "warning"}>
        {kind === "app" && "Any app on this computer can claim this address. "}
        {isOwn
          ? "Continue only if you just ran “loft login” on this computer."
          : "Continue only if you just started this in an app you trust."}
      </Note>
      {isOwn ? (
        <Field label="Name" name="name" required maxLength={100} defaultValue={name} />
      ) : (
        <>
          <Field label="Name" name="name" hint="Shown on everything it writes in threads." required maxLength={100} />
          <LimitsFields
            value={draft}
            onChange={(next) => {
              // What was wrong may be right now.
              if (agree.isError) {
                agree.reset();
              }
              setDraft(next);
            }}
          />
          <OneOf label="Expires" options={LIFETIMES} value={lifetime} onChange={setLifetime} />
        </>
      )}
      {agree.error !== null && (
        <p role="alert" className="text-sm text-error-foreground">
          {agree.error.message}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          variant="outline"
          disabled={isDone}
          onClick={() => {
            // Not to the program: anybody can make a link to here, and it would lead wherever they want.
            leave("/");
          }}
        >
          Decline
        </Button>
        <Button type="submit" disabled={isDone}>
          Allow
        </Button>
      </div>
    </form>
  );
}
