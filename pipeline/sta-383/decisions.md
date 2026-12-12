# Decisions: STA-383

### STA-383 · step 4 · 2026-12-12 08:08 — Photos sets the decoder option through Glide.init

- Question: How does Photos turn off the animation decoder for AVIF files?
- Alternatives: `Glide.init` with default options when the app starts; a `GlideModule` entry in the manifest; an `AppGlideModule` of Photos' own in place of `expo-image`'s; `android:largeHeap`.
- Choice: `Glide.init`, because the manifest entry has no effect beside `expo-image`'s generated class, Photos' own module would mean building `expo-image` from source, and a larger heap hides the cause. Glide marks the method `@VisibleForTesting`, although it is public and its own documentation points to it.
- Cost to reverse: low, two Kotlin files and one test.
- Tags: device, process
