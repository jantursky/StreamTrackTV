package com.jantursky.streamtracktv.ui

import com.jantursky.streamtracktv.core.insights.HourRange
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeFormatterBuilder
import java.time.format.FormatStyle
import java.time.format.TextStyle
import java.time.temporal.ChronoField
import java.util.Locale

/** Languages the app ships strings for. Dates and weekdays follow the app language, not the device's first language. */
private val SHIPPED_LANGUAGES =
    setOf(
        "en",
        "sk",
        "cs",
        "de",
        "fr",
        "es",
        "it",
        "pt",
        "nl",
        "pl",
        "ru",
        "tr",
        "uk",
        "ja",
        "ko",
        "zh",
        "ar",
        "hi",
        "id",
        "in",
        "vi",
        "th",
        "sv",
        "da",
        "fi",
        "nb",
        "no",
        "el",
        "hu",
        "ro",
        "bg",
        "hr",
        "sl",
        "lt",
        "lv",
    )

/**
 * The locale for dates and numbers: the first device language the app has strings for, else US English.
 * Without this, a device whose first language is unsupported shows dates in that language next to English labels.
 */
fun appLocale(deviceLocales: List<Locale> = listOf(Locale.getDefault())): Locale =
    deviceLocales.firstOrNull { it.language in SHIPPED_LANGUAGES } ?: Locale.US

private const val MS_PER_MINUTE = 60_000L
private const val MINUTES_PER_HOUR = 60L

/** `2 h 05 min`, `3 h`, `45 min` or `0 min`. Rounded down to whole minutes. */
fun formatDuration(ms: Long): String {
    val minutes = ms.coerceAtLeast(0) / MS_PER_MINUTE
    val hours = minutes / MINUTES_PER_HOUR
    val rest = minutes % MINUTES_PER_HOUR
    return when {
        hours == 0L -> "$rest min"
        rest == 0L -> "$hours h"
        else -> "$hours h ${rest.toString().padStart(2, '0')} min"
    }
}

/** `18:00–23:00`. The end of the day reads as `24:00`. */
fun formatHourRange(range: HourRange): String =
    "${range.startHour.toString().padStart(2, '0')}:00–${range.endHour.toString().padStart(2, '0')}:00"

/** `19:05` today, `Sat 19:05` within the last week, else the date. */
fun formatMoment(epochMs: Long, today: LocalDate, zone: ZoneId, locale: Locale = appLocale()): String {
    val local = Instant.ofEpochMilli(epochMs).atZone(zone)
    val time = local.format(DateTimeFormatter.ofPattern("HH:mm", locale))
    val days = today.toEpochDay() - local.toLocalDate().toEpochDay()
    return when {
        days == 0L -> time
        days in -1..DAYS_SHOWN_AS_WEEKDAY -> "${local.format(DateTimeFormatter.ofPattern("EEE", locale))} $time"
        else -> local.format(DateTimeFormatter.ofPattern("d MMM", locale))
    }
}

private const val DAYS_SHOWN_AS_WEEKDAY = 6L

/** `1,234` style grouping for counts. */
fun formatCount(count: Long, locale: Locale = appLocale()): String = String.format(locale, "%,d", count)

/**
 * Short localized day name and the time of the full [hour] in the device's clock style, for example
 * `Tue 9:00 PM` or `Di. 21:00`. Only the hour is known, so the minute is always `:00`.
 */
fun formatDayHour(day: LocalDate, hour: Int, locale: Locale = appLocale()): String {
    val formatter =
        DateTimeFormatterBuilder()
            .appendText(ChronoField.DAY_OF_WEEK, TextStyle.SHORT)
            .appendLiteral(' ')
            .appendLocalized(null, FormatStyle.SHORT)
            .toFormatter(locale)
    return day.atTime(hour, 0).format(formatter)
}
