import type { Source } from "@loft/domain/Settings";
import { Override } from "@loft/ui/settingsLayout";
import { viewOf } from "@loft/domain/ThreadView";
import type { SaidView } from "@loft/domain/ThreadView";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { useRef } from "react";
import type { ReactNode } from "react";

import { useChosen } from "#/appearance/appearance.ts";
import { sceneOf } from "#/components/view/pictured.ts";
import type { Scene } from "#/components/view/pictured.ts";
import { ThreadPicture } from "#/components/view/ThreadPicture.tsx";
import type { PictureHandle } from "#/components/view/ThreadPicture.tsx";
import { ViewFields } from "#/components/view/ViewFields.tsx";

interface ViewSettingsProps {
  readonly from?: Source | undefined;
  readonly says: SaidView;
  readonly onSay: (says: SaidView) => void;
  readonly scene: Scene;
  readonly onScene: (scene: Scene) => void;
  /** More fields whose choice is seen in the picture. */
  readonly children?: ReactNode;
}

/** What of an agent's work threads show, beside a picture of one that goes along. */
export function ViewSettings({ from, says, onSay, scene, onScene, children }: ViewSettingsProps) {
  const { answers, questions, answeredQuestions } = useChosen();
  const isSearched = useIsSearched();
  const picture = useRef<PictureHandle>(null);
  return (
    <div className="@container rounded-xl border border-border/60 bg-card shadow-xs/5">
      <div className="grid grid-cols-[minmax(0,1fr)] @2xl:grid-cols-[minmax(0,1fr)_19rem]">
        {!isSearched && (
          <div className="sticky top-0 z-10 rounded-t-xl border-b bg-background @2xl:static @2xl:rounded-s-xl @2xl:rounded-tr-none @2xl:border-e @2xl:border-b-0">
            <ThreadPicture
              view={viewOf(says)}
              answers={answers}
              asks={{ questions, answeredQuestions }}
              scene={scene}
              handle={picture}
              className="h-64 @2xl:sticky @2xl:top-0 @2xl:h-[min(100%,calc(100dvh-5rem),54rem)] md:@2xl:h-[min(100%,calc(100dvh-7rem),54rem)] lg:@2xl:h-[min(100%,calc(100dvh-9rem),54rem)]"
            />
          </div>
        )}
        <div className="p-1 select-none">
          <Override from={from}>
            <ViewFields
              says={says}
              onSay={(next) => {
                if (scene.moment !== "done") {
                  onScene(sceneOf("done"));
                }
                onSay(next);
              }}
              onPoint={(key) => {
                picture.current?.point(key);
              }}
            />
          </Override>
          {children}
        </div>
      </div>
    </div>
  );
}
