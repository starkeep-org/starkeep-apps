/**
 * The cloud's refusal of an account that may not use Photos.
 *
 * A cloud operator can limit an account to chosen apps. The cloud then answers
 * every request for another app's data with a 403 that carries this code and
 * one sentence for the member. Every other 403 means something else, such as
 * an expired session.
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

/** Another member's photos no longer open: somebody ended the view, or one of the two may not use Photos. */
export class ViewEndedError extends AppNotAllowedError {
  constructor() {
    super("This view has ended.");
    this.name = "ViewEndedError";
  }
}

/** The sentence of a refusal, or null for any other answer. */
export function refusalSentence(status: number, body: string): string | null {
  if (status !== 403) return null;
  try {
    const { code, error } = JSON.parse(body) as { code?: unknown; error?: unknown };
    return code === APP_NOT_ALLOWED && typeof error === "string" ? error : null;
  } catch {
    return null;
  }
}
