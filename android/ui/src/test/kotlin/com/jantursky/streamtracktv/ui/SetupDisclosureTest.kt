package com.jantursky.streamtracktv.ui

import android.content.Intent
import android.provider.Settings
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performSemanticsAction
import com.jantursky.streamtracktv.collector.Requirement
import com.jantursky.streamtracktv.collector.RequirementStatus
import com.jantursky.streamtracktv.ui.setup.SetupScreen
import com.jantursky.streamtracktv.ui.theme.StreamTrackTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import kotlin.test.assertEquals

@OptIn(ExperimentalTestApi::class)
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w960dp-h3000dp-xhdpi")
class SetupDisclosureTest {
    @get:Rule
    val compose = createComposeRule()

    private var opened = 0

    private fun show(intent: Intent?, opensMainSettings: Boolean = false) {
        val status = RequirementStatus(Requirement.ACCESSIBILITY, false, intent, COMMAND, opensMainSettings)
        compose.setContent {
            StreamTrackTheme {
                SetupScreen(listOf(status)) {
                    opened++
                    intent != null
                }
            }
        }
    }

    private fun click(text: String) {
        compose.onNodeWithText(text).performSemanticsAction(SemanticsActions.OnClick)
    }

    @Test
    fun `main settings open only after consent, with the command beside them`() {
        show(Intent(Settings.ACTION_SETTINGS), opensMainSettings = true)
        compose.onNodeWithText(COMMAND).assertDoesNotExist()
        click("Open settings")
        compose.onNodeWithText("Remote counter permission").assertExists()
        assertEquals(0, opened)
        click("I agree, open settings")
        assertEquals(1, opened)
        compose.onNodeWithText(COMMAND).assertExists()
    }

    @Test
    fun `a TV without any settings screen shows the command only after consent`() {
        show(intent = null)
        compose.onNodeWithText(COMMAND).assertDoesNotExist()
        click("Open settings")
        click("I agree, open settings")
        compose.onNodeWithText(COMMAND).assertExists()
    }

    @Test
    fun `declining opens nothing and shows no command`() {
        show(Intent(Settings.ACTION_SETTINGS), opensMainSettings = true)
        click("Open settings")
        click("No thanks")
        assertEquals(0, opened)
        compose.onNodeWithText(COMMAND).assertDoesNotExist()
    }

    @Test
    fun `the disclosure takes focus on decline`() {
        show(Intent(Settings.ACTION_SETTINGS), opensMainSettings = true)
        click("Open settings")
        compose.onNodeWithText("No thanks").assertIsFocused()
    }

    private companion object {
        const val COMMAND = "adb shell example"
    }
}
