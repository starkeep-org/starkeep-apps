// The setup file of a run without markers, which scenario-marks.mjs adds to a Jest wrapper
// config after the package's own setup files. It turns `it.failing` and `test.failing`, and
// their `only` and `skip` forms, into the plain call, so Jest reports each marked test's
// real result. A test that imports `it` from @jest/globals gets the same function.
for (const name of ["it", "test"]) {
  const plain = globalThis[name];
  if (typeof plain?.failing !== "function") continue;
  plain.failing = plain;
  if (plain.only) plain.only.failing = plain.only;
  if (plain.skip) plain.skip.failing = plain.skip;
}
