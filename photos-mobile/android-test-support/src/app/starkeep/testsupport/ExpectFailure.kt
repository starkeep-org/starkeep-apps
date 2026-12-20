package app.starkeep.testsupport

import org.junit.Test

/**
 * The line that the helper prints to the test's output on an expected failure, followed by
 * `<class>#<method>` of the test that failed as expected.
 */
const val EXPECTED_FAILURE_LINE = "[expectFailure] expected failure"

/**
 * Runs [block] as an expected failure, as `it.fails` does in Vitest. Wrap the assertions
 * that a known defect keeps from holding, and name the defect's ticket in a comment:
 *
 * ```
 * @Test
 * fun `asks for no charging (PHOTOS-MOBSYNC-020)`() {
 *   // STA-221
 *   expectFailure { assertFalse(request.constraints.requiresCharging()) }
 * }
 * ```
 *
 * The test passes while [block] fails an assertion, and fails with "Expected to fail, but
 * passed." once [block] passes, so a fixed defect shows. Any other exception from [block]
 * fails the test as it stands. On an expected failure, the helper prints a line that names
 * the test, so the test's output shows that the known defect still holds.
 */
fun expectFailure(block: () -> Unit) {
  try {
    block()
  } catch (failure: AssertionError) {
    println("$EXPECTED_FAILURE_LINE ${callingTest()}")
    return
  }
  throw AssertionError("Expected to fail, but passed.")
}

// The JUnit test method that called the helper, found as the first method on the stack that
// carries @Test, so a call from inside a lambda or a local helper still names the test.
private fun callingTest(): String {
  val loader = Thread.currentThread().contextClassLoader
  for (frame in Throwable().stackTrace) {
    val method =
      runCatching { Class.forName(frame.className, false, loader).getMethod(frame.methodName) }
        .getOrNull() ?: continue
    if (method.isAnnotationPresent(Test::class.java)) return "${frame.className}#${frame.methodName}"
  }
  throw IllegalStateException("expectFailure runs only inside a JUnit @Test method.")
}
