package com.jantursky.streamtracktv.ui.settings

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.jantursky.streamtracktv.ui.R
import com.jantursky.streamtracktv.ui.components.OptionRow
import com.jantursky.streamtracktv.ui.components.PillButton
import com.jantursky.streamtracktv.ui.theme.LocalPalette

/** Choice list: System default first, then each app language by its own name. [selected] null means system. */
@Composable
fun LanguageScreen(selected: String?, onChoose: (String?) -> Unit, onBack: () -> Unit) {
    LazyColumn(verticalArrangement = Arrangement.spacedBy(16.dp), contentPadding = PaddingValues(bottom = 48.dp)) {
        item {
            Text(
                stringResource(R.string.settings_language),
                style = MaterialTheme.typography.displayMedium,
                color = LocalPalette.current.ink,
            )
            Spacer(Modifier.height(16.dp))
            PillButton(stringResource(R.string.back), onBack)
        }
        item {
            OptionRow(
                stringResource(R.string.settings_language_system),
                if (selected == null) CHECK else "",
                { onChoose(null) },
            )
        }
        items(APP_LANGUAGES, key = { it.tag }) { language ->
            OptionRow(
                language.nativeName,
                if (matches(selected, language.tag)) CHECK else "",
                { onChoose(language.tag) },
            )
        }
    }
}

internal fun matches(selected: String?, tag: String): Boolean = selected != null && selected.equals(tag, ignoreCase = true)

private const val CHECK = "✓"
