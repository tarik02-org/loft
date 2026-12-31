import { isCalm } from "@loft/ui/appearance";
import { useEffect, useEffectEvent, useState } from "react";
import type { RefObject } from "react";
import { flushSync } from "react-dom";

import type { AsksLook } from "#/components/requests/asksLook.ts";
import { glide, GLIDES } from "#/components/view/glide.ts";
import type { Scene } from "#/components/view/pictured.ts";
import { FOUND_BEFORE } from "#/components/view/useFollowedView.ts";

interface Stage {
  readonly scene: Scene;
  readonly asks: AsksLook;
  /** Whether it has only just come to that scene. */
  readonly isOnWay: boolean;
}

/**
 * Goes from one scene to the next so that a person sees what they have chosen for questions: first how these are there
 * without it, and then with it.
 */
export function useStage(
  { scene, questions, answeredQuestions }: AsksLook & { readonly scene: Scene },
  root: RefObject<HTMLElement | null>,
): Stage {
  const [stage, setStage] = useState<Stage>({ scene, asks: { questions, answeredQuestions }, isOnWay: false });
  const go = useEffectEvent((next: Stage) => {
    const draw = () => {
      flushSync(() => {
        setStage(next);
      });
    };
    if (root.current === null) {
      draw();
    } else {
      glide(root.current, draw);
    }
  });
  useEffect(() => {
    const { asks, isOnWay } = stage;
    const isElsewhere = stage.scene !== scene;
    const isOther = asks.questions !== questions || asks.answeredQuestions !== answeredQuestions;
    if (!isElsewhere && !isOnWay && !isOther) {
      return undefined;
    }
    const comes = isElsewhere || !isOnWay ? 0 : isCalm() ? 0 : GLIDES;
    const timer = window.setTimeout(
      () => {
        if (isElsewhere) {
          go({ scene, asks, isOnWay: true });
        } else if (isOther) {
          go({ scene, asks: { questions, answeredQuestions }, isOnWay: false });
        } else {
          setStage({ scene, asks, isOnWay: false });
        }
      },
      isOther && isOnWay ? comes + FOUND_BEFORE : comes,
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [stage, scene, questions, answeredQuestions]);
  return stage;
}
