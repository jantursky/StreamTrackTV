package com.jantursky.streamtracktv.ui.setup

import android.content.ActivityNotFoundException
import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import com.jantursky.streamtracktv.collector.AndroidPermissions
import com.jantursky.streamtracktv.collector.Requirement
import com.jantursky.streamtracktv.collector.RequirementStatus
import com.jantursky.streamtracktv.ui.R
import com.jantursky.streamtracktv.ui.components.Caption
import com.jantursky.streamtracktv.ui.components.FocusSurface
import com.jantursky.streamtracktv.ui.components.PillButton
import com.jantursky.streamtracktv.ui.components.QrCodeImage
import com.jantursky.streamtracktv.ui.components.StatusMark
import com.jantursky.streamtracktv.ui.theme.LocalPalette
import com.jantursky.streamtracktv.ui.theme.RoundedIcon

/** Checklist of the three permissions, re-read every time the user comes back from the settings. */
@Composable
fun SetupRoute(permissions: AndroidPermissions) {
    var statuses by remember { mutableStateOf(permissions.statuses()) }
    var reenable by remember { mutableStateOf(permissions.screenshotNeedsReenable()) }
    LifecycleResumeEffect(permissions) {
        statuses = permissions.statuses()
        reenable = permissions.screenshotNeedsReenable()
        onPauseOrDispose { }
    }
    val context = LocalContext.current
    SetupScreen(statuses, screenshotNeedsReenable = reenable) { status -> openSettings(context, status) }
}

private fun openSettings(context: Context, status: RequirementStatus): Boolean {
    val intent = status.settingsIntent ?: return false
    return try {
        context.startActivity(intent)
        true
    } catch (_: ActivityNotFoundException) {
        false
    }
}

/** [onOpen] returns false when the settings screen could not be opened; the adb fallback is shown then. */
@Composable
fun SetupScreen(statuses: List<RequirementStatus>, screenshotNeedsReenable: Boolean = false, onOpen: (RequirementStatus) -> Boolean) {
    val palette = LocalPalette.current
    LazyColumn(verticalArrangement = Arrangement.spacedBy(24.dp), contentPadding = PaddingValues(bottom = 48.dp)) {
        item {
            Text(
                stringResource(R.string.setup_title),
                style = MaterialTheme.typography.displayMedium,
                color = palette.ink,
            )
            Spacer(Modifier.height(8.dp))
            Text(stringResource(R.string.setup_body), style = MaterialTheme.typography.bodyLarge, color = palette.text)
        }
        items(statuses, key = { it.requirement }) { status -> RequirementCard(status, onOpen) }
        if (screenshotNeedsReenable) {
            item {
                FocusSurface(onClick = null, modifier = Modifier.fillMaxWidth()) {
                    Column {
                        Text(
                            stringResource(R.string.setup_capture_title),
                            style = MaterialTheme.typography.headlineSmall,
                            color = palette.ink,
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(
                            stringResource(R.string.setup_capture_body),
                            style = MaterialTheme.typography.bodyMedium,
                            color = palette.text,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun RequirementCard(status: RequirementStatus, onOpen: (RequirementStatus) -> Boolean) {
    val palette = LocalPalette.current
    // The accessibility service always goes through the disclosure first, even where only adb can turn it on.
    val needsConsent = status.requirement == Requirement.ACCESSIBILITY
    var manual by remember(status.requirement) { mutableStateOf(!needsConsent && status.settingsIntent == null) }
    var disclosing by remember(status.requirement) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth()) {
        FocusSurface(onClick = null, modifier = Modifier.fillMaxWidth()) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(
                        stringResource(status.requirement.title()),
                        style = MaterialTheme.typography.headlineSmall,
                        color = palette.ink,
                    )
                    Spacer(Modifier.height(4.dp))
                    Text(
                        stringResource(status.requirement.body()),
                        style = MaterialTheme.typography.bodyMedium,
                        color = palette.text,
                    )
                }
                Spacer(Modifier.width(24.dp))
                StatusMark(status.granted, stringResource(R.string.setup_done), stringResource(R.string.setup_needed))
            }
        }
        if (!status.granted && manual) {
            // Outside the focusable card on purpose: a focus target taller than the screen makes the list
            // jump up and down as focus moves, and the QR code could never be read.
            Spacer(Modifier.height(12.dp))
            ManualSteps(status.adbCommand)
        }
        if (!status.granted && (needsConsent || status.settingsIntent != null)) {
            Spacer(Modifier.height(12.dp))
            if (needsConsent && disclosing) {
                AccessibilityDisclosure(
                    onAgree = {
                        disclosing = false
                        manual = !onOpen(status) || status.opensMainSettings
                    },
                    onDecline = { disclosing = false },
                )
            } else {
                PillButton(
                    stringResource(R.string.setup_open),
                    onClick = {
                        if (needsConsent) {
                            disclosing = true
                        } else {
                            manual = !onOpen(status)
                        }
                    },
                    primary = true,
                )
            }
        }
    }
}

/**
 * Prominent disclosure shown before the accessibility settings open. Consent needs the explicit
 * "Agree" button. Back, or any other way of leaving, is a decline: nothing is opened and nothing is consented to.
 */
@Composable
private fun AccessibilityDisclosure(onAgree: () -> Unit, onDecline: () -> Unit) {
    val palette = LocalPalette.current
    BackHandler(onBack = onDecline)
    // The button that opened this is gone, so focus would fall back to the menu and leave the choice off screen.
    // Decline takes it: a second press by habit must not count as consent.
    val decline = remember { FocusRequester() }
    LaunchedEffect(Unit) { decline.requestFocus() }
    Column(
        Modifier
            .fillMaxWidth()
            .background(palette.canvas, RoundedIcon)
            .padding(16.dp),
    ) {
        Text(
            stringResource(R.string.disclosure_accessibility_title),
            style = MaterialTheme.typography.titleMedium,
            color = palette.ink,
        )
        Spacer(Modifier.height(8.dp))
        Text(
            stringResource(R.string.disclosure_accessibility_body),
            style = MaterialTheme.typography.bodyMedium,
            color = palette.text,
        )
        Spacer(Modifier.height(16.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            PillButton(stringResource(R.string.disclosure_accessibility_agree), onClick = onAgree, primary = true)
            PillButton(
                stringResource(R.string.disclosure_accessibility_decline),
                onClick = onDecline,
                modifier = Modifier.focusRequester(decline),
            )
        }
    }
}

/** The adb command beside its QR code, compact enough to sit on screen with its card. */
@Composable
private fun ManualSteps(command: String) {
    val palette = LocalPalette.current
    Row(
        Modifier
            .fillMaxWidth()
            .background(palette.canvas, RoundedIcon)
            .padding(16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Caption(stringResource(R.string.setup_manual))
            Spacer(Modifier.height(8.dp))
            Text(
                command,
                style = MaterialTheme.typography.bodyMedium.copy(fontFamily = FontFamily.Monospace),
                color = palette.ink,
            )
            Spacer(Modifier.height(8.dp))
            Caption(stringResource(R.string.setup_qr_hint))
        }
        Spacer(Modifier.width(24.dp))
        QrCodeImage(command, QR_SIZE, stringResource(R.string.setup_qr_description))
    }
}

private val QR_SIZE = 160.dp

private fun Requirement.title(): Int =
    when (this) {
        Requirement.USAGE_ACCESS -> R.string.setup_usage_title
        Requirement.ACCESSIBILITY -> R.string.setup_accessibility_title
        Requirement.BATTERY_OPTIMIZATION -> R.string.setup_battery_title
    }

private fun Requirement.body(): Int =
    when (this) {
        Requirement.USAGE_ACCESS -> R.string.setup_usage_body
        Requirement.ACCESSIBILITY -> R.string.setup_accessibility_body
        Requirement.BATTERY_OPTIMIZATION -> R.string.setup_battery_body
    }
