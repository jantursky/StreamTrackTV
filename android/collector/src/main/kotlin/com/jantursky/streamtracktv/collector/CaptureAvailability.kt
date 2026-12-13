package com.jantursky.streamtracktv.collector

import android.content.Context

/**
 * Remote capture is part of the GitHub APK only. The Google Play build (`-PplayStore=true`) sets
 * `R.bool.capture_available` to false and drops the screenshot capability from the accessibility service, so
 * the setting, the setup hint and the poll loop are all left out there.
 */
fun Context.isCaptureAvailable(): Boolean = resources.getBoolean(R.bool.capture_available)
