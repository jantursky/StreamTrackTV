package com.jantursky.streamtracktv.ui.settings

import androidx.appcompat.app.AppCompatDelegate
import androidx.core.os.LocaleListCompat

/** One app language: a BCP 47 tag and its name in its own language. */
class AppLanguage(val tag: String, val nativeName: String)

val APP_LANGUAGES: List<AppLanguage> =
    listOf(
        AppLanguage("en", "English"),
        AppLanguage("sk", "Slovenčina"),
        AppLanguage("cs", "Čeština"),
        AppLanguage("de", "Deutsch"),
        AppLanguage("fr", "Français"),
        AppLanguage("es", "Español"),
        AppLanguage("it", "Italiano"),
        AppLanguage("pt-BR", "Português (Brasil)"),
        AppLanguage("nl", "Nederlands"),
        AppLanguage("pl", "Polski"),
        AppLanguage("ru", "Русский"),
        AppLanguage("tr", "Türkçe"),
        AppLanguage("uk", "Українська"),
        AppLanguage("ja", "日本語"),
        AppLanguage("ko", "한국어"),
        AppLanguage("zh-CN", "中文（简体）"),
        AppLanguage("zh-TW", "中文（繁體）"),
        AppLanguage("ar", "العربية"),
        AppLanguage("hi", "हिन्दी"),
        AppLanguage("id", "Bahasa Indonesia"),
        AppLanguage("vi", "Tiếng Việt"),
        AppLanguage("th", "ไทย"),
        AppLanguage("sv", "Svenska"),
        AppLanguage("da", "Dansk"),
        AppLanguage("fi", "Suomi"),
        AppLanguage("nb", "Norsk bokmål"),
        AppLanguage("el", "Ελληνικά"),
        AppLanguage("hu", "Magyar"),
        AppLanguage("ro", "Română"),
        AppLanguage("bg", "Български"),
        AppLanguage("hr", "Hrvatski"),
        AppLanguage("sl", "Slovenščina"),
        AppLanguage("lt", "Lietuvių"),
        AppLanguage("lv", "Latviešu"),
    )

/**
 * The tag chosen for this app, or null while it follows the system.
 * AppCompat stores the choice: through the platform LocaleManager from Android 13, in its own storage below.
 */
fun currentAppLanguageTag(): String? {
    val locales = AppCompatDelegate.getApplicationLocales()
    return if (locales.isEmpty) null else locales[0]?.toLanguageTag()
}

/** Applies [tag] now; null clears the choice and follows the system. */
fun setAppLanguage(tag: String?) {
    AppCompatDelegate.setApplicationLocales(
        if (tag == null) LocaleListCompat.getEmptyLocaleList() else LocaleListCompat.forLanguageTags(tag),
    )
}
