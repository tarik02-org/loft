import type { Said } from "@loft/domain/Settings";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { LONGEST_WORD, MOST_WORDS } from "@loft/domain/speech";
import { KeptInput } from "@loft/ui/KeptInput";
import { SettingsRow, sourceName } from "@loft/ui/settingsLayout";

type Words = ReadonlyArray<string>;

interface SpeechWordsRowProps {
  readonly part: SettingsPart;
  readonly said: Words | undefined;
  /** What the places above this one say, which holds too. */
  readonly above: ReadonlyArray<Said<Words>>;
  readonly onSay: (words: Words | undefined) => Promise<unknown> | void;
}

/** Between commas, each once. */
const wordsIn = (text: string): Words =>
  [...new Set(text.split(",").map((word) => word.trim().slice(0, LONGEST_WORD)))]
    .filter((word) => word !== "")
    .slice(0, MOST_WORDS);

/** Names to be spelled so in what somebody dictates. */
export function SpeechWordsRow({ part, said, above, onSay }: SpeechWordsRowProps) {
  return (
    <SettingsRow
      {...part}
      {...(above.length === 0
        ? {}
        : {
            description: `Added to those from ${above.map(({ source }) => sourceName(source)).join(" and ")}: ${above.flatMap(({ value }) => value).join(", ")}.`,
          })}
      control={
        <KeptInput
          name={part.title}
          aria-label={part.title}
          placeholder="Loft, kubectl, Grafana"
          className="w-72 max-w-full"
          value={said?.join(", ") ?? ""}
          isKept
          onTell={(text) => {
            const words = wordsIn(text);
            return onSay(words.length === 0 ? undefined : words);
          }}
        />
      }
    />
  );
}
