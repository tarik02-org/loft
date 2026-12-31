import { Outline, OutlineLines } from "@loft/ui/Outline";

const ANSWER = [94, 88, 97, 61, 0, 90, 96, 72];

/** The outline of a conversation that is being read: what somebody said, and what came of it. It ends above the field. */
export const ThreadOutline = () => (
  <Outline className="flex min-h-0 flex-1 flex-col justify-end ps-(--workspace-gutter) pe-[calc(var(--workspace-gutter)+var(--glance-inset,0px))] pb-10 max-md:pb-28">
    <div aria-hidden className="mx-auto grid w-full max-w-(--chat-content-max-width) gap-8">
      {[42, 58].map((width) => (
        <div key={width} className="grid gap-8">
          <span className="ms-auto h-11 rounded-xl bg-message" style={{ width: `${width}%` }} />
          <OutlineLines lines={ANSWER} className="ps-2.5" />
        </div>
      ))}
    </div>
  </Outline>
);
