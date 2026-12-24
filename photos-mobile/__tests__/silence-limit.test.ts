/** The check that the network client's limit on silence is in force. */
import { expect, it } from "vitest";
import { missingSilenceLimit } from "../src/silence-limit";

it("says nothing about a client that gives up on a silent request", () => {
  expect(missingSilenceLimit({ readLimitMs: 60_000 })).toBeNull();
});

it("names a client without the limit", () => {
  expect(missingSilenceLimit({ readLimitMs: 0 })).toMatch(/^\[network\] .*no read limit/);
  expect(missingSilenceLimit({} as never)).toMatch(/^\[network\] .*no read limit/);
});

it("names a binary without the module", () => {
  expect(missingSilenceLimit(null)).toMatch(/^\[network\] .*not in this binary/);
});
