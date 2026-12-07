package com.jantursky.streamtracktv.core.capture

/** Why a capture has no image. The snapshot is still sent. Mirrors `CAPTURE_WITHHELD_REASONS` in `packages/schema`. */
public enum class WithheldReason(public val wireName: String) {
    PROTECTED_CONTENT("protected_content"),
    NOT_CAPTURED_HERE("not_captured_here"),
    SCREEN_OFF("screen_off"),
    ANDROID_VERSION("android_version"),
    EXCLUDED_APP("excluded_app"),
    NO_CAPABILITY("no_capability"),
}

/** Why the TV turned a request down outright. Mirrors `CAPTURE_REFUSED_REASONS` in `packages/schema`. */
public enum class RefusedReason(public val wireName: String) {
    SCREEN_OFF("screen_off"),
    CAPTURE_DISABLED("capture_disabled"),
    NOT_READY("not_ready"),
}

/** The app in front at capture time. An excluded app carries neither name nor package. */
public sealed interface Foreground {
    public data class App(val name: String, val packageName: String) : Foreground

    public data object Excluded : Foreground
}

/** The day's screen-time goal at capture time. Mirrors the `goal.state` values of the snapshot schema. */
public enum class CaptureGoalState(public val wireName: String) {
    NONE("none"),
    UNDER("under"),
    NEAR("near"),
    REACHED("reached"),
}

/**
 * What the TV was doing when the owner asked. Deliberately small: no text from the screen, no list of installed
 * apps, no PIN, no tokens, nothing about the account.
 */
public data class CaptureSnapshot(
    val capturedAtMs: Long,
    /** Null when no app could be determined. */
    val foreground: Foreground?,
    /** How long the foreground app has been in front since it came to the front. */
    val sessionMs: Long,
    val appTodayMs: Long,
    val screenOnTodayMs: Long,
    val keyPressesToday: Long,
    val goalState: CaptureGoalState,
    val goalUsedMs: Long? = null,
    val goalLimitMs: Long? = null,
)
