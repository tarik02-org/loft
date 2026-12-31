import { log, measure } from "@loft/client/telemetry/log";

const look = (type: string, take: (entry: PerformanceEntry) => void) => {
  if (PerformanceObserver.supportedEntryTypes.includes(type)) {
    new PerformanceObserver((list) => {
      list.getEntries().forEach(take);
    }).observe({ type, buffered: true });
  }
};

/** What nobody caught, how long the page took to load, and when it does not react. */
export const watchPage = (): void => {
  window.addEventListener("error", ({ error }: ErrorEvent) => {
    // Some browsers report what is no error this way, such as an observer that ran twice in a frame.
    if (error instanceof Error) {
      log.error("Something was not caught", { error });
    }
  });
  window.addEventListener("unhandledrejection", ({ reason }) => {
    log.error("A promise was rejected, and nobody took notice", { error: reason });
  });

  look("navigation", ({ duration }) => {
    measure("load", duration);
  });
  look("longtask", ({ duration }) => {
    measure("longTask", duration);
  });
};
