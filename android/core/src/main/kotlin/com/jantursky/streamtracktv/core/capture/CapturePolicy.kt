package com.jantursky.streamtracktv.core.capture

/** Android 11 (API 30) is the first version where an accessibility service can take a screenshot. */
public const val SCREENSHOT_MIN_API: Int = 30

/**
 * Screens where no image is ever taken: this app (its lock screen and PIN screens), the system settings that can
 * show a Wi-Fi or account password, and the system UI and installer. A superset of what is strictly secret, on
 * purpose: a missing picture costs little, a leaked password costs a lot.
 */
public val NEVER_CAPTURE_PACKAGES: Set<String> =
    setOf(
        "com.android.settings",
        "com.android.tv.settings",
        "com.google.android.tvsettings",
        "com.android.systemui",
        "com.android.packageinstaller",
        "com.google.android.packageinstaller",
        "com.android.permissioncontroller",
    )

/** What to do with a request, decided before anything is captured. */
public sealed interface CaptureDecision {
    /** Do not capture and do not send a snapshot: tell the server why. */
    public data class Refuse(val reason: RefusedReason) : CaptureDecision

    /** Send the snapshot with no image, for [reason]. */
    public data class SnapshotOnly(val reason: WithheldReason) : CaptureDecision

    /** Take the screenshot. */
    public data object TakeImage : CaptureDecision
}

/** The facts [decideCapture] looks at. */
public data class CaptureConditions(
    val captureEnabled: Boolean,
    /** The screen is on and interactive. */
    val screenOn: Boolean,
    /** The accessibility service was granted the screenshot capability. */
    val canTakeScreenshot: Boolean,
    val sdkInt: Int,
    val foregroundPackage: String?,
    val excludedPackages: Set<String>,
    /** The package name of this app. */
    val ownPackage: String,
)

/** First checks of a request: the switch, the screen, then why an image cannot or must not be taken. */
public fun decideCapture(c: CaptureConditions): CaptureDecision {
    val pkg = c.foregroundPackage
    return when {
        !c.captureEnabled -> {
            CaptureDecision.Refuse(RefusedReason.CAPTURE_DISABLED)
        }

        !c.screenOn -> {
            CaptureDecision.Refuse(RefusedReason.SCREEN_OFF)
        }

        c.sdkInt < SCREENSHOT_MIN_API -> {
            CaptureDecision.SnapshotOnly(WithheldReason.ANDROID_VERSION)
        }

        !c.canTakeScreenshot -> {
            CaptureDecision.SnapshotOnly(WithheldReason.NO_CAPABILITY)
        }

        pkg != null && pkg in c.excludedPackages -> {
            CaptureDecision.SnapshotOnly(WithheldReason.EXCLUDED_APP)
        }

        pkg != null && (pkg == c.ownPackage || pkg in NEVER_CAPTURE_PACKAGES) -> {
            CaptureDecision.SnapshotOnly(WithheldReason.NOT_CAPTURED_HERE)
        }

        else -> {
            CaptureDecision.TakeImage
        }
    }
}

/** Largest side of the uploaded image, in pixels. */
public const val CAPTURE_MAX_WIDTH_PX: Int = 1280
public const val CAPTURE_JPEG_QUALITY: Int = 70

/** Size after scaling so the width is at most [CAPTURE_MAX_WIDTH_PX], keeping the aspect ratio. Never scales up. */
public fun scaledSize(width: Int, height: Int): Pair<Int, Int> {
    require(width > 0 && height > 0) { "The screenshot has no size" }
    if (width <= CAPTURE_MAX_WIDTH_PX) return width to height
    val scaledHeight = (height.toLong() * CAPTURE_MAX_WIDTH_PX / width).toInt().coerceAtLeast(1)
    return CAPTURE_MAX_WIDTH_PX to scaledHeight
}

/**
 * True when every sampled pixel is black. Protected (DRM) content comes back as a black frame, and so does a screen
 * that is off. [pixels] is a sample of ARGB values.
 */
public fun isBlackFrame(pixels: IntArray): Boolean = pixels.isNotEmpty() && pixels.all { (it and RGB_MASK) == 0 }

private const val RGB_MASK: Int = 0x00FFFFFF
