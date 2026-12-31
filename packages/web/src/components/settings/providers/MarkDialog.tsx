import type { Reason } from "@loft/utils/Reason";
import { useStart } from "@loft/plugin/client/start";
import * as Effect from "effect/Effect";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { MarkedProvider, ProviderMark } from "@loft/domain/Provider";
import { Button } from "@loft/ui/button";
import { FormDialog } from "@loft/ui/dialogs";
import { FieldGroup, Labeled, OneOf } from "@loft/ui/fields";
import { Input } from "@loft/ui/input";
import { Failed } from "@loft/ui/notes";
import { Tip } from "@loft/ui/Tip";
import { cn } from "@loft/ui/utils";
import * as SearchWords from "@loft/utils/SearchWords";
import { useRef, useState } from "react";

import { DRAWINGS, SERVICES } from "@loft/ui/drawings";
import { signOf } from "@loft/ui/makerSign";
import { LookOf } from "@loft/ui/MakerMark";
import { pictureOf } from "#/components/settings/providers/pictureOf.ts";
import { useSetProviderMark } from "@loft/client/queries/models";

type Kind = ProviderMark["_tag"];
const KINDS: ReadonlyArray<{ readonly id: Kind; readonly name: string }> = [
  { id: "Drawing", name: "Built in" },
  { id: "Letters", name: "Letters" },
  { id: "Picture", name: "Your image" },
];

/** What a mark is found by that people know by another name too. */
const ALSO: ReadonlyMap<string, string> = new Map([
  ["GPT", "OpenAI"],
  ["GLM", "Z.ai"],
  ["Grok", "xAI"],
  ["Kimi", "Moonshot"],
  ["Meta", "Llama"],
  ["Qwen", "Alibaba"],
]);
const MARKS = [...new Set([...DRAWINGS.keys(), ...SERVICES.keys()])]
  .map((name) => ({ name, title: ALSO.has(name) ? `${ALSO.get(name)} (${name})` : name }))
  .toSorted((one, other) => one.title.localeCompare(other.title));

const HUES = [0, 30, 60, 90, 130, 165, 200, 230, 260, 290, 320, 345] as const;
/** As a person sees one letter, whatever it is made of. */
const LETTERS = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const firstTwo = (written: string) =>
  [...LETTERS.segment(written.trim())]
    .slice(0, 2)
    .map(({ segment }) => segment)
    .join("");

interface MarkDialogProps {
  readonly provider: MarkedProvider;
  readonly onClose: () => void;
}

/** Asks how a provider is to look. */
export function MarkDialog({ provider: { name, usual, own }, onClose }: MarkDialogProps) {
  const save = useSetProviderMark();
  const sign = signOf(name);
  const chooser = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<Kind>(own?._tag ?? "Drawing");
  const [drawing, setDrawing] = useState(own?._tag === "Drawing" ? own.name : usual);
  const [letters, setLetters] = useState(own?._tag === "Letters" ? own.letters : sign.letters);
  const [hue, setHue] = useState(own?._tag === "Letters" ? own.hue : sign.hue);
  const [png, setPng] = useState(own?._tag === "Picture" ? own.png : undefined);
  const [problem, setProblem] = useState<Reason>();
  const start = useStart();
  const [query, setQuery] = useState("");

  const markNow = (): ProviderMark | null => {
    switch (kind) {
      case "Drawing":
        return drawing === null ? null : { _tag: kind, name: drawing };
      case "Letters":
        return firstTwo(letters) === "" ? null : { _tag: kind, letters: firstTwo(letters), hue };
      case "Picture":
        return png === undefined ? null : { _tag: kind, png };
    }
  };
  const mark = markNow();
  const words = SearchWords.of(query);
  const found = MARKS.filter(({ title }) => words.length === 0 || SearchWords.areIn(title, words));
  return (
    <FormDialog
      title={`Icon of ${name}`}
      onClose={onClose}
      onSubmit={() => {
        if (mark === null) {
          throw new Error(kind === "Picture" ? "Choose an image" : "Choose an icon");
        }
        return save.mutateAsync({ name, mark });
      }}
    >
      <div className="flex items-center gap-3">
        <LookOf name={name} mark={mark} usual={usual} className="size-8" />
        <LookOf name={name} mark={mark} usual={usual} />
      </div>
      <OneOf label="Kind" options={KINDS} value={kind} onChange={setKind} />
      {kind === "Drawing" && (
        <div className="grid gap-2">
          <Input
            aria-label="Search icons"
            placeholder="Search icons…"
            value={query}
            onChange={({ currentTarget }) => {
              setQuery(currentTarget.value);
            }}
          />
          <RadioGroup
            aria-label="Icons"
            value={drawing}
            onValueChange={setDrawing}
            className="grid max-h-56 grid-cols-[repeat(auto-fill,minmax(2.25rem,1fr))] gap-1 overflow-y-auto"
          >
            {found.map(({ name: one, title }) => (
              <Tip key={one} says={title}>
                <Radio.Root
                  value={one}
                  aria-label={title}
                  className={cn(
                    "flex aspect-square cursor-pointer items-center justify-center rounded-md outline-none hover:bg-foreground/10 focus-visible:ring-2 focus-visible:ring-ring",
                    one === drawing && "bg-primary/15 ring-1 ring-primary",
                  )}
                >
                  <LookOf name={one} mark={{ _tag: "Drawing", name: one }} usual={null} className="size-5" />
                </Radio.Root>
              </Tip>
            ))}
          </RadioGroup>
          {found.length === 0 && <p className="text-center text-sm text-muted-foreground">No results</p>}
        </div>
      )}
      {kind === "Letters" && (
        <>
          <Labeled label="One or two letters">
            <Input
              required
              className="w-24"
              value={letters}
              onChange={({ currentTarget }) => {
                setLetters(currentTarget.value);
              }}
            />
          </Labeled>
          <FieldGroup label="Color">
            <RadioGroup aria-label="Color" value={hue} onValueChange={setHue} className="flex flex-wrap gap-1.5">
              {[...new Set([sign.hue, ...HUES])].map((one) => (
                <Radio.Root
                  key={one}
                  value={one}
                  aria-label={one === sign.hue ? "Default color" : `Color at ${one}°`}
                  className={cn(
                    "cursor-pointer rounded-md p-1 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    one === hue && "ring-1 ring-primary",
                  )}
                >
                  <LookOf
                    name={name}
                    mark={{ _tag: "Letters", letters: firstTwo(letters) || "A", hue: one }}
                    usual={null}
                    className="size-6"
                  />
                </Radio.Root>
              ))}
            </RadioGroup>
          </FieldGroup>
        </>
      )}
      {kind === "Picture" && (
        <div className="grid justify-items-start gap-2">
          <input
            ref={chooser}
            type="file"
            accept="image/*"
            className="hidden"
            aria-label="Image for the provider"
            onChange={({ currentTarget }) => {
              const [file] = currentTarget.files ?? [];
              // The same one can be chosen again, after it was changed.
              currentTarget.value = "";
              if (file !== undefined) {
                setProblem(undefined);
                // The one before is not to be saved for it.
                setPng(undefined);
                start(Effect.match(pictureOf(file), { onSuccess: setPng, onFailure: setProblem }));
              }
            }}
          />
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              chooser.current?.click();
            }}
          >
            Choose an image…
          </Button>
          <p className="text-xs text-muted-foreground">Square images look best. Loft keeps a small copy.</p>
        </div>
      )}
      {own !== null && (
        <Button
          size="xs"
          variant="outline"
          className="justify-self-start"
          isBusy={save.isPending}
          onClick={() => {
            void save.mutateAsync({ name, mark: null }).then(onClose, setProblem);
          }}
        >
          Reset to default
        </Button>
      )}
      {problem !== undefined && <Failed error={problem} />}
    </FormDialog>
  );
}
