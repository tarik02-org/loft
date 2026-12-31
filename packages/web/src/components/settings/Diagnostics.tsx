import type { Notice, SignalState } from "@loft/domain/Diagnostics";
import { settingsParts } from "@loft/domain/SettingsPart";
import { Collapsible } from "@loft/ui/Collapsible";
import { Tip } from "@loft/ui/Tip";
import { Empty, Note, State } from "@loft/ui/notes";
import { CopyButton } from "@loft/ui/parts";
import { ScrollArea } from "@loft/ui/scroll-area";
import { SettingsOutline } from "@loft/ui/SettingsOutline";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import * as Elapsed from "@loft/utils/Elapsed";
import { ActivityIcon } from "lucide-react";
import { useState } from "react";

import type { OwnPage } from "#/components/frame/page.ts";
import { ownLinesFirst } from "#/components/settings/ownLinesFirst.ts";
import { asText, detailOf, useDiagnostics } from "#/components/settings/useDiagnostics.ts";

const PARTS = settingsParts({
  version: { title: "Version", words: "loft release update runs since uptime" },
  notices: {
    title: "Warnings and errors",
    description: "Recent problems in Loft's server and the app.",
    words: "log problems failures debug",
  },
  telemetry: {
    title: "OpenTelemetry export",
    description: "Where logs, traces and metrics are sent. Set by the server's OTEL_* variables.",
    words: "otlp monitoring observability",
  },
  logs: { title: "Logs", description: "What the server and the app are doing." },
  traces: { title: "Traces", description: "The steps of each request or run, and how long they took." },
  metrics: { title: "Metrics", description: "Counts and durations, such as tokens and model calls." },
});

/** How the server and the app are. */
function Diagnostics() {
  const diagnostics = useDiagnostics();
  const now = useNow();
  if (diagnostics === undefined) {
    return <SettingsOutline sections={[{ count: 1 }, { ...PARTS.notices, count: 1 }, PARTS.telemetry]} />;
  }
  const { version, startedAt, notices, signals, misconfigured } = diagnostics;
  return (
    <>
      <SettingsSection id={null} title="Diagnostics">
        <SettingsRow
          {...PARTS.version}
          title={`Loft ${version}`}
          words={`${PARTS.version.title} ${PARTS.version.words}`}
          description={`Running for ${since(startedAt, now)}`}
          control={
            <CopyButton text={asText(diagnostics)} label="Copy as text" words="Copy as text" variant="outline" />
          }
        />
      </SettingsSection>
      <SettingsSection
        {...PARTS.notices}
        says={notices.map(({ message }) => message)}
        more="This list is cleared when the server stops."
      >
        {notices.length === 0 ? <Empty>No problems.</Empty> : <Notices notices={notices} now={now} />}
      </SettingsSection>
      <SettingsSection {...PARTS.telemetry}>
        {signals.map((state) => (
          <SettingsRow
            key={state.signal}
            {...PARTS[state.signal]}
            words={`${PARTS[state.signal].description ?? ""} ${state.to ?? ""} ${state.problem ?? ""}`}
            description={<Sending state={state} />}
            state={<Standing state={state} now={now} />}
          />
        ))}
        {misconfigured !== null && (
          <div className="px-3 py-3 sm:px-4">
            <Note tone="bad">Nothing is sent: {misconfigured}.</Note>
          </div>
        )}
      </SettingsSection>
    </>
  );
}

const since = (at: number, now: number): string => {
  const time = Elapsed.since(at, now);
  return time === "now" ? "less than a minute" : time;
};

const HEADINGS = ["Time", "Level", "From", "Message"];

function Notices({ notices, now }: { readonly notices: ReadonlyArray<Notice>; readonly now: number }) {
  return (
    <ScrollArea radius="none" chainVerticalScroll scrollFade hideScrollbars className="w-full max-w-full">
      <table className="w-full min-w-[560px] table-fixed text-left text-xs">
        <colgroup>
          <col className="w-24" />
          <col className="w-20" />
          <col className="w-20" />
          <col />
        </colgroup>
        <thead className="border-b border-border/60 text-2xs uppercase tracking-widest text-faint-foreground">
          <tr>
            {HEADINGS.map((heading) => (
              <th key={heading} className="px-4 py-2.5 font-semibold whitespace-nowrap">
                {heading}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {notices.map((notice) => (
            <NoticeRow key={notice.id} notice={notice} now={now} />
          ))}
        </tbody>
      </table>
    </ScrollArea>
  );
}

function NoticeRow({ notice, now }: { readonly notice: Notice; readonly now: number }) {
  const [isOpen, setIsOpen] = useState(false);
  const { at, level, from, message, times } = notice;
  const detail = ownLinesFirst(detailOf(notice));
  return (
    <tr className="hover:bg-muted/15">
      <Tip says={new Date(at).toLocaleString()}>
        <td className="px-4 py-3 align-top font-mono whitespace-nowrap text-muted-foreground tabular-nums">
          {Elapsed.ago(at, now)}
        </td>
      </Tip>
      <td className="px-4 py-3 align-top">
        <span
          className={cn(
            "inline-flex rounded-sm bg-muted px-1.5 py-0.5 font-mono text-2xs font-medium uppercase",
            level === "Error" ? "text-destructive" : "text-warning-foreground",
          )}
        >
          {level}
        </span>
      </td>
      <td className="px-4 py-3 align-top text-muted-foreground">{from}</td>
      <td className="px-4 py-3 align-top">
        <div className="font-medium text-foreground">
          {message}
          {times > 1 && <span className="ms-2 font-normal text-muted-foreground tabular-nums">{times} times</span>}
        </div>
        {detail !== "" && (
          <Collapsible
            className="mt-1 font-mono text-2xs break-words whitespace-pre-wrap text-muted-foreground"
            folded="2lh"
            expanded={isOpen}
            onToggle={() => {
              setIsOpen(!isOpen);
            }}
          >
            {detail}
          </Collapsible>
        )}
      </td>
    </tr>
  );
}

function Standing({ state: { to, sentAt, problem }, now }: { readonly state: SignalState; readonly now: number }) {
  return to === null ? (
    <State tone="quiet">Off</State>
  ) : problem !== null ? (
    <State tone="bad">Not sent</State>
  ) : sentAt === null ? (
    <State tone="quiet">Nothing sent yet</State>
  ) : (
    <State tone="good">Sent {Elapsed.ago(sentAt, now)}</State>
  );
}

const Sending = ({ state: { signal, to, problem, dropped } }: { readonly state: SignalState }) => (
  <>
    {PARTS[signal].description}
    {to !== null && <span className="block font-mono text-2xs">{to}</span>}
    {problem !== null && <span className="block text-error-foreground">{problem}</span>}
    {dropped > 0 && <span className="block">{dropped} dropped</span>}
  </>
);

export const diagnosticsPage: OwnPage = {
  name: "diagnostics",
  title: "Diagnostics",
  icon: ActivityIcon,
  words: "logs errors telemetry version health status server",
  parts: Object.values(PARTS),
  body: Diagnostics,
};
