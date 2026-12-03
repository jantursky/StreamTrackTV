package com.jantursky.streamtracktv.collector

import android.app.AppOpsManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.PowerManager
import android.os.Process
import android.provider.Settings

private const val FRAMEWORK_STUBS_PACKAGE = "com.google.android.tv.frameworkpackagestubs"

/** What the app needs from the user before it can collect anything. */
enum class Requirement { USAGE_ACCESS, ACCESSIBILITY, BATTERY_OPTIMIZATION }

/**
 * State of one requirement. [settingsIntent] is null when this TV has no screen for it; the
 * checklist then shows [adbCommand] instead. [opensMainSettings] means the TV has no direct link to
 * the screen, so [settingsIntent] opens its main settings and the command stays on screen as well.
 */
data class RequirementStatus(
    val requirement: Requirement,
    val granted: Boolean,
    val settingsIntent: Intent?,
    val adbCommand: String,
    val opensMainSettings: Boolean = false,
)

/** adb command that grants [requirement] to [packageName] from a computer. */
fun adbCommand(requirement: Requirement, packageName: String): String =
    when (requirement) {
        Requirement.USAGE_ACCESS -> {
            "adb shell appops set $packageName GET_USAGE_STATS allow"
        }

        Requirement.ACCESSIBILITY -> {
            // `pkg/.rest` is the short component form; it keeps the line short enough to type from the TV.
            val service = KeyPressService::class.java.name.removePrefix(packageName)
            "adb shell settings put secure enabled_accessibility_services $packageName/$service" +
                " && adb shell settings put secure accessibility_enabled 1"
        }

        Requirement.BATTERY_OPTIMIZATION -> {
            "adb shell dumpsys deviceidle whitelist +$packageName"
        }
    }

/** Reads the current state of every [Requirement] from the system. */
class AndroidPermissions(private val context: Context) {
    private val packageName = context.packageName

    fun statuses(): List<RequirementStatus> =
        Requirement.entries.map { requirement ->
            val direct = settingsIntent(requirement.settingsAction())
            // Some TVs, Shield among them, have accessibility settings but no direct link to them.
            val main =
                if (direct == null && requirement == Requirement.ACCESSIBILITY) {
                    settingsIntent(Settings.ACTION_SETTINGS)
                } else {
                    null
                }
            RequirementStatus(
                requirement = requirement,
                granted = isGranted(requirement),
                settingsIntent = direct ?: main,
                adbCommand = adbCommand(requirement, packageName),
                opensMainSettings = main != null,
            )
        }

    private fun isGranted(requirement: Requirement): Boolean =
        when (requirement) {
            Requirement.USAGE_ACCESS -> {
                hasUsageAccess()
            }

            Requirement.ACCESSIBILITY -> {
                isServiceEnabled()
            }

            Requirement.BATTERY_OPTIMIZATION -> {
                context.getSystemService(PowerManager::class.java)?.isIgnoringBatteryOptimizations(packageName) == true
            }
        }

    private fun Requirement.settingsAction(): String =
        when (this) {
            Requirement.USAGE_ACCESS -> Settings.ACTION_USAGE_ACCESS_SETTINGS
            Requirement.ACCESSIBILITY -> Settings.ACTION_ACCESSIBILITY_SETTINGS
            Requirement.BATTERY_OPTIMIZATION -> Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS
        }

    private fun settingsIntent(action: String): Intent? {
        val intent = Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val target = context.packageManager.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY)
        // Android TV ships a stub that only shows "no app can handle this action" for screens it lacks.
        return intent.takeIf { target != null && target.activityInfo.packageName != FRAMEWORK_STUBS_PACKAGE }
    }

    private fun hasUsageAccess(): Boolean {
        val appOps = context.getSystemService(AppOpsManager::class.java) ?: return false
        val mode = appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), packageName)
        return if (mode == AppOpsManager.MODE_DEFAULT) {
            context.checkSelfPermission(android.Manifest.permission.PACKAGE_USAGE_STATS) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            mode == AppOpsManager.MODE_ALLOWED
        }
    }

    private fun isServiceEnabled(): Boolean {
        val own = ComponentName(context, KeyPressService::class.java)
        val enabled =
            Settings.Secure
                .getString(
                    context.contentResolver,
                    Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES,
                ).orEmpty()
        return enabled.split(':').any { ComponentName.unflattenFromString(it) == own }
    }
}
