import assert from "node:assert/strict";
import { test } from "node:test";
import { dropGone, giveBack, hasUnsent, keepUnsent, unsentIn } from "../src/unsaved";

const LABEL = "New task";
const inField = () => unsentIn("trip", LABEL);

test("Every text that came back stands in the field, one after the other", () => {
  for (const text of ["Passports", "Maps", "Tickets"]) giveBack("trip", LABEL, text);
  const seen = [];
  for (; inField(); keepUnsent("trip", LABEL, "")) seen.push(inField());
  assert.deepEqual(seen, ["Passports", "Maps", "Tickets"]);
  assert.equal(hasUnsent(), false);
});

test("A text that comes back replaces nothing that somebody types", () => {
  keepUnsent("trip", LABEL, "Snacks");
  giveBack("trip", LABEL, "Maps");
  keepUnsent("trip", LABEL, "Snacks and water");
  assert.equal(inField(), "Snacks and water");
  keepUnsent("trip", LABEL, "");
  assert.equal(inField(), "Maps");
  keepUnsent("trip", LABEL, "");
});

test("A place that is gone is told only when it held a text", () => {
  keepUnsent("trip", LABEL, " ");
  assert.equal(hasUnsent(), false);
  assert.deepEqual(dropGone(() => false), []);
  keepUnsent("trip", LABEL, "Maps");
  assert.deepEqual(dropGone(() => false), ["trip"]);
  assert.equal(inField(), "");
});
