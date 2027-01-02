// The players on the page know of each other: only one plays at a time, and one of the same video goes on where another
// one was left.

const players = new Set<HTMLVideoElement>();

const isSame = (one: HTMLVideoElement, other: HTMLVideoElement) =>
  one !== other && one.getAttribute("src") === other.getAttribute("src");

const goTo = (video: HTMLVideoElement, seconds: number) => {
  if (video.readyState >= HTMLMediaElement.HAVE_METADATA) {
    video.currentTime = seconds;
  } else {
    const onLoaded = () => {
      video.currentTime = seconds;
    };
    video.addEventListener("loadedmetadata", onLoaded, { once: true });
  }
};

const copyOver = (from: HTMLVideoElement, to: HTMLVideoElement) => {
  goTo(to, from.currentTime);
  to.volume = from.volume;
  to.muted = from.muted;
  to.playbackRate = from.playbackRate;
  to.loop = from.loop;
};

/** Has a player be one of them, until what it answers is called: it gives back then how far it was. */
export function joinPlayers(video: HTMLVideoElement): () => void {
  const before = [...players].findLast((one) => isSame(one, video));
  if (before !== undefined) {
    const wasPlaying = !before.paused;
    copyOver(before, video);
    before.pause();
    if (wasPlaying) {
      // A browser may refuse, and then it waits to be pressed.
      video.play().catch(() => undefined);
    }
  }
  players.add(video);
  const onPlay = () => {
    for (const one of players) {
      if (one !== video) {
        one.pause();
      }
    }
  };
  video.addEventListener("play", onPlay);
  return () => {
    video.removeEventListener("play", onPlay);
    players.delete(video);
    // One that is taken off the page would go on to be heard.
    video.pause();
    for (const one of players) {
      if (isSame(one, video)) {
        copyOver(video, one);
      }
    }
  };
}
