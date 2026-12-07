package com.jantursky.streamtracktv.core.capture

/** How often the TV asks the server for a capture request while polling. */
public const val CAPTURE_POLL_INTERVAL_MS: Long = 10_000L

/** The notice that tells people nearby a capture was taken stays up at least this long. */
public const val CAPTURE_NOTICE_MIN_MS: Long = 3_000L

/**
 * Polling runs only while the owner turned capture on, the TV is paired and the screen is interactive. Any other
 * state means no network call at all: with capture off the TV never asks the server anything about capture.
 */
public fun shouldPollForCapture(captureEnabled: Boolean, paired: Boolean, screenInteractive: Boolean): Boolean =
    captureEnabled && paired && screenInteractive
