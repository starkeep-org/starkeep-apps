package app.starkeep.avif

import android.app.Application
import com.bumptech.glide.Glide
import com.bumptech.glide.GlideBuilder
import com.bumptech.glide.request.RequestOptions
import com.github.penfeizhou.animation.glide.AnimationDecoderOption
import expo.modules.core.interfaces.ApplicationLifecycleListener

/**
 * Decodes every AVIF as a still, so no image fills the app's Java heap (STA-383).
 *
 * `expo-image` links two AVIF decoders into Glide, and the one for animations
 * comes first. It costs Java heap in two ways, and Android caps that heap at
 * 192 MB on many phones:
 *
 *  - **It reads a whole file to ask whether the file is an AVIF.**
 *    `AVIFParser.isAVIF` copies everything the stream holds into two arrays.
 *    Glide asks about every source, so a 139 MB video took 132 MiB of heap once
 *    and failed to take it a second time.
 *  - **It plays a still as an animation of one frame.** The frame passes
 *    through a Java buffer of width × height × 4 bytes, which is 4.7 MB for a
 *    tile's 1280 px preview. Twenty tiles that load together fill half the
 *    limit.
 *
 * The option skips both. Glide's own AVIF decoder then reads a few header bytes
 * to recognise a file, and decodes into a bitmap, whose pixels live outside the
 * Java heap. An animated AVIF shows its first frame.
 *
 * ## Why at the application's start, through `Glide.init`
 *
 * Glide takes its default options once, when it starts, and the app's first
 * image starts it. Its declarative routes are closed here: an app may hold one
 * `AppGlideModule`, which `expo-image` owns, and the class that `expo-image`
 * ships turns manifest modules off. `Glide.init` still runs `expo-image`'s own
 * options and components after these.
 */
object StillAvifDecoding : ApplicationLifecycleListener {
  override fun onCreate(application: Application) {
    Glide.init(
      application,
      GlideBuilder().setDefaultRequestOptions(
        RequestOptions().set(AnimationDecoderOption.DISABLE_ANIMATION_AVIF_DECODER, true),
      ),
    )
  }
}
