/**
 * The cloud's refusal of an account that may not use Photos.
 *
 * A cloud operator can limit an account to chosen apps. The cloud then answers
 * this phone's requests with a 403 that carries this code and one sentence for
 * the member. Every other 403 means something else.
 */

/** The platform's code, as it stands in the refusal's body. */
const APP_NOT_ALLOWED = "APP_NOT_ALLOWED";

/** The message is the cloud's sentence, and is shown as it is. */
export class AppNotAllowedError extends Error {
  constructor(sentence: string) {
    super(sentence);
    this.name = "AppNotAllowedError";
  }
}

/** The error for a refusal's parsed body, or null for any other answer. */
export function appRefusal(status: number, body: unknown): AppNotAllowedError | null {
  const { code, error } = (body ?? {}) as { code?: unknown; error?: unknown };
  return status === 403 && code === APP_NOT_ALLOWED && typeof error === "string"
    ? new AppNotAllowedError(error)
    : null;
}

/**
 * `fetchImpl` for a sync transport: a refusal throws {@link AppNotAllowedError},
 * where the transport would throw its own text around the raw body.
 *
 * Only for the transport. The public links and the change notices read a 403
 * themselves, and a throw reads to them as a phone with no network.
 */
export function throwingAppRefusal(fetchImpl: typeof fetch): typeof fetch {
  return async (input, init) => {
    const res = await fetchImpl(input, init);
    if (res.status === 403) {
      const refusal = appRefusal(res.status, await res.clone().json().catch(() => null));
      if (refusal) throw refusal;
    }
    return res;
  };
}
