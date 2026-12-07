package com.jantursky.streamtracktv.collector

import android.accessibilityservice.AccessibilityService
import android.graphics.Bitmap
import android.os.Build
import android.view.Display
import androidx.annotation.RequiresApi
import androidx.core.graphics.get
import androidx.core.graphics.scale
import com.jantursky.streamtracktv.core.capture.CAPTURE_JPEG_QUALITY
import com.jantursky.streamtracktv.core.capture.isBlackFrame
import com.jantursky.streamtracktv.core.capture.scaledSize
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import kotlin.coroutines.resume

/** What a screenshot attempt came back with. */
sealed interface ShotResult {
    /** A JPEG, already scaled. */
    class Image(val jpeg: ByteArray) : ShotResult

    /** Every sampled pixel was black: protected content, or nothing on screen. */
    data object Black : ShotResult

    /** The window forbids screenshots (`FLAG_SECURE`). */
    data object SecureWindow : ShotResult

    /** Any other failure. */
    data object Failed : ShotResult
}

fun interface ScreenshotSource {
    suspend fun take(): ShotResult
}

/** Takes the screenshot through the accessibility service (API 30+). */
@RequiresApi(Build.VERSION_CODES.R)
class AccessibilityScreenshotSource(private val service: AccessibilityService) : ScreenshotSource {
    override suspend fun take(): ShotResult {
        val taken =
            suspendCancellableCoroutine { cont ->
                service.takeScreenshot(
                    Display.DEFAULT_DISPLAY,
                    Runnable::run,
                    object : AccessibilityService.TakeScreenshotCallback {
                        override fun onSuccess(screenshot: AccessibilityService.ScreenshotResult) {
                            val bitmap =
                                try {
                                    Bitmap
                                        .wrapHardwareBuffer(screenshot.hardwareBuffer, screenshot.colorSpace)
                                        ?.copy(Bitmap.Config.ARGB_8888, false)
                                } finally {
                                    screenshot.hardwareBuffer.close()
                                }
                            cont.resume(bitmap?.let { Shot.Pixels(it) } ?: Shot.Error(false))
                        }

                        override fun onFailure(errorCode: Int) {
                            // Before Android 14 a secure window is reported as an internal error; the black frame check then catches it.
                            val secure =
                                Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
                                    errorCode == AccessibilityService.ERROR_TAKE_SCREENSHOT_SECURE_WINDOW
                            cont.resume(Shot.Error(secure))
                        }
                    },
                )
            }
        return when (taken) {
            is Shot.Error -> if (taken.secure) ShotResult.SecureWindow else ShotResult.Failed
            is Shot.Pixels -> withContext(Dispatchers.Default) { encode(taken.bitmap) }
        }
    }

    private fun encode(bitmap: Bitmap): ShotResult {
        try {
            if (isBlackFrame(sample(bitmap))) return ShotResult.Black
            val (w, h) = scaledSize(bitmap.width, bitmap.height)
            val scaled = if (w == bitmap.width) bitmap else bitmap.scale(w, h)
            val out = ByteArrayOutputStream()
            val ok = scaled.compress(Bitmap.CompressFormat.JPEG, CAPTURE_JPEG_QUALITY, out)
            if (scaled !== bitmap) scaled.recycle()
            return if (ok) ShotResult.Image(out.toByteArray()) else ShotResult.Failed
        } finally {
            bitmap.recycle()
        }
    }

    /** A grid of pixels across the frame: enough to tell a black frame from a dark picture. */
    private fun sample(bitmap: Bitmap): IntArray {
        val pixels = IntArray(GRID * GRID)
        for (y in 0 until GRID) {
            for (x in 0 until GRID) {
                pixels[y * GRID + x] = bitmap[(bitmap.width - 1) * x / (GRID - 1), (bitmap.height - 1) * y / (GRID - 1)]
            }
        }
        return pixels
    }

    private sealed interface Shot {
        class Pixels(val bitmap: Bitmap) : Shot

        class Error(val secure: Boolean) : Shot
    }

    private companion object {
        const val GRID = 12
    }
}
