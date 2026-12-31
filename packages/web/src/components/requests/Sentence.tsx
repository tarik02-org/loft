import { HOW_LONG } from "@loft/client/requests/longer";
import type { PlaceInSentence } from "@loft/client/requests/longer";
import type { Chosen } from "@loft/client/answering/useLonger";
import { thingsInSentence } from "@loft/domain/accessWords";
import { showHidden } from "@loft/domain/hiddenText";
import type { Thing } from "@loft/domain/Permission";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "@loft/ui/menu";
import { Sheet, SHEET_ROW } from "@loft/ui/Sheet";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { useContext, useState } from "react";

import { ThumbContext } from "#/components/requests/ThumbContext.ts";
import { calledServer } from "@loft/client/connection/serverTitles";

interface PressedProps<Id extends string> {
  readonly label: string;
  readonly value: Id;
  readonly options: ReadonlyArray<readonly [id: Id, words: string]>;
  readonly onChange: (value: Id) => void;
}

const UNDERLINED = "underline decoration-muted-foreground/60 decoration-dotted underline-offset-4";
// Padding of what is inline makes room for a finger, and does not move the lines.
const PRESSED =
  "cursor-pointer rounded-sm py-1 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-accent max-md:py-3 pointer-coarse:py-3";

/** Words of a sentence that can be pressed for others. They stay text, and wrap as text does. */
function Pressed<Id extends string>({ label, value, options, onChange }: PressedProps<Id>) {
  const isByThumb = useContext(ThumbContext);
  const [isOpen, setIsOpen] = useState(false);
  const all = options.map(([id, words]) => [id, showHidden(words)] as const);
  const said = (all.find(([id]) => id === value)?.[1] ?? "").split(" ");
  const words = (
    <>
      <span className={UNDERLINED}>
        {said.slice(0, -1).join(" ")}
        {said.length > 1 && " "}
      </span>
      {/* The arrow does not begin a line of its own. */}
      <span className="whitespace-nowrap">
        <span className={UNDERLINED}>{said.at(-1)}</span>
        <ChevronDownIcon aria-hidden className="ms-0.5 inline size-3 align-[-0.1em] text-muted-foreground" />
      </span>
    </>
  );
  if (all.length < 2) {
    return <span className="font-medium">{said.join(" ")}</span>;
  }
  if (isByThumb) {
    const open = () => {
      setIsOpen(true);
    };
    return (
      <>
        <span
          role="button"
          tabIndex={0}
          aria-label={`${label}: ${said.join(" ")}`}
          aria-haspopup="dialog"
          className={PRESSED}
          onClick={open}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              open();
            }
          }}
        >
          {words}
        </span>
        <Sheet open={isOpen} onOpenChange={setIsOpen} label={label}>
          <div className="px-2">
            {all.map(([id, text]) => (
              <button
                key={id}
                type="button"
                className={SHEET_ROW}
                onClick={() => {
                  onChange(id);
                  setIsOpen(false);
                }}
              >
                <span className="min-w-0 flex-1 wrap-anywhere">{text}</span>
                {id === value && <CheckIcon />}
              </button>
            ))}
          </div>
        </Sheet>
      </>
    );
  }
  return (
    <Menu>
      <MenuTrigger
        nativeButton={false}
        aria-label={`${label}: ${said.join(" ")}`}
        className={PRESSED}
        render={<span />}
      >
        {words}
      </MenuTrigger>
      <MenuPopup align="start">
        <MenuRadioGroup
          value={value}
          onValueChange={(next: Id) => {
            onChange(next);
          }}
        >
          {all.map(([id, text]) => (
            <MenuRadioItem key={id} value={id} closeOnClick>
              {text}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}

interface SentenceProps {
  readonly verb: "Allow" | "Never";
  readonly steps: ReadonlyArray<ReadonlyArray<Thing>>;
  /** None where it can only be for this turn. */
  readonly places: ReadonlyArray<PlaceInSentence>;
  readonly value: Chosen;
  readonly onChange: (value: Chosen) => void;
}

/** What is said for longer, where and for how long, in one sentence. */
export function Sentence({ verb, steps, places, value, onChange }: SentenceProps) {
  const { step, place, howLong } = value;
  const isOnlyTurn = places.length === 0;
  return (
    <p className="text-sm leading-7 wrap-anywhere max-md:text-base max-md:leading-9">
      {verb}{" "}
      <Pressed
        label="What"
        value={String(step)}
        options={steps.map((things, index) => [String(index), thingsInSentence(things, calledServer)])}
        onChange={(next) => {
          onChange({ ...value, step: Number(next) });
        }}
      />{" "}
      {/* A turn is somewhere already. */}
      {howLong !== "turn" && (
        <>
          <Pressed
            label="Where"
            value={place}
            options={places.map(({ id, words }) => [id, words])}
            onChange={(next) => {
              onChange({ ...value, place: next });
            }}
          />{" "}
        </>
      )}
      <Pressed
        label="How long"
        value={howLong}
        options={isOnlyTurn ? HOW_LONG.filter(([id]) => id === "turn") : HOW_LONG}
        onChange={(next) => {
          onChange({ ...value, howLong: next });
        }}
      />
    </p>
  );
}
