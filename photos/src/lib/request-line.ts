/**
 * One line for the page's requests in the cloud.
 *
 * Each request runs Photos and the data server, so it takes two of the
 * account's functions, and an account has ten by default. The page therefore
 * sends at most three requests at once. The ones that a person waits for go
 * first. A request leaves the line at its answer, or after ten seconds, so a
 * silent server never stops the page.
 */

export const IN_FLIGHT_MAX = 3;
export const LEAVES_AFTER_MS = 10_000;

/** The reads that fill a page, in the order in which the page needs them. */
const ORDER = [
  /^\/api\/photos\/library(\?|$)/,
  /\/renditions$/,
  /^\/api\/photos\/cover$/,
  /^\/api\/albums$/,
  /^\/api\/library-views$/,
  /^\/api\/library-views\/[^/]+\/library(\?|$)/,
  /^\/api\/public-links$/,
];

/** The place of a request in the line. Everything that the list above does not name goes first: the member asked for it. */
export function rankOf(method: string, path: string): number {
  return method === "GET" || path.endsWith("/renditions") ? ORDER.findIndex((form) => form.test(path)) : -1;
}

export interface RequestLine {
  run<T>(rank: number, send: () => Promise<T>): Promise<T>;
}

export function createRequestLine(): RequestLine {
  const waiting: Array<{ rank: number; start: () => void }> = [];
  let inFlight = 0;

  function next(): void {
    while (inFlight < IN_FLIGHT_MAX && waiting.length > 0) {
      const first = waiting.reduce((best, each) => (each.rank < best.rank ? each : best));
      waiting.splice(waiting.indexOf(first), 1);
      first.start();
    }
  }

  return {
    run: (rank, send) =>
      new Promise((resolve, reject) => {
        const start = () => {
          inFlight += 1;
          let left = false;
          const leave = () => {
            if (left) return;
            left = true;
            clearTimeout(timer);
            inFlight -= 1;
            next();
          };
          const timer = setTimeout(leave, LEAVES_AFTER_MS);
          send().then(resolve, reject).finally(leave);
        };
        waiting.push({ rank, start });
        // The requests of one render arrive one by one, so the choice waits for the last.
        queueMicrotask(next);
      }),
  };
}
