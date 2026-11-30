package com.jantursky.streamtracktv.ui.storage

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.jantursky.streamtracktv.data.settings.StorageChoice
import com.jantursky.streamtracktv.ui.R
import com.jantursky.streamtracktv.ui.UiGraph
import com.jantursky.streamtracktv.ui.components.FocusSurface
import com.jantursky.streamtracktv.ui.theme.LocalPalette
import com.jantursky.streamtracktv.ui.theme.SafeArea
import kotlinx.coroutines.launch

class StorageChoiceViewModel(private val graph: UiGraph) : ViewModel() {
    fun chooseLocal() = save(StorageChoice.LOCAL)

    fun chooseServer() = save(StorageChoice.SERVER)

    private fun save(choice: StorageChoice) {
        viewModelScope.launch { graph.settings.setStorageChoice(choice) }
    }
}

/** Asked once, before anything is sent: keep the data on this TV, or upload it to a server. */
@Composable
fun StorageChoiceRoute(viewModel: StorageChoiceViewModel) {
    val palette = LocalPalette.current
    Column(
        Modifier
            .fillMaxSize()
            .padding(SafeArea)
            .widthIn(max = 1100.dp),
        verticalArrangement = Arrangement.Center,
    ) {
        Text(
            stringResource(R.string.storage_title),
            style = MaterialTheme.typography.displayMedium,
            color = palette.ink,
        )
        Spacer(Modifier.height(16.dp))
        Text(
            stringResource(R.string.storage_body),
            style = MaterialTheme.typography.bodyLarge,
            color = palette.text,
        )
        Spacer(Modifier.height(40.dp))
        FocusSurface(onClick = viewModel::chooseLocal, modifier = Modifier.fillMaxWidth()) {
            Text(stringResource(R.string.storage_local), style = MaterialTheme.typography.titleLarge, color = palette.ink)
            Spacer(Modifier.height(8.dp))
            Text(stringResource(R.string.storage_local_body), style = MaterialTheme.typography.bodyMedium, color = palette.text)
        }
        Spacer(Modifier.height(20.dp))
        FocusSurface(onClick = viewModel::chooseServer, modifier = Modifier.fillMaxWidth()) {
            Text(stringResource(R.string.storage_server), style = MaterialTheme.typography.titleLarge, color = palette.ink)
            Spacer(Modifier.height(8.dp))
            Text(stringResource(R.string.storage_server_body), style = MaterialTheme.typography.bodyMedium, color = palette.text)
        }
    }
}
