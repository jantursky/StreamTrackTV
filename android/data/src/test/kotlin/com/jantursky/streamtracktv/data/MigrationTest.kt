package com.jantursky.streamtracktv.data

import android.app.Instrumentation
import android.content.Context
import androidx.room.Room
import androidx.room.testing.MigrationTestHelper
import androidx.sqlite.db.SupportSQLiteDatabase
import androidx.test.core.app.ApplicationProvider
import com.jantursky.streamtracktv.data.db.StreamTrackDatabase
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import java.io.File
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Guards the auto-migration from the first exported schema to the current one. A bad migration would
 * crash installed TVs at startup, so this runs in every unit test pass instead of waiting for a device.
 */
@RunWith(RobolectricTestRunner::class)
class MigrationTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()

    @Test
    fun versionOneRowsSurviveTheMigrationToTheCurrentVersion() {
        val helper = MigrationTestHelper(instrumentation(), StreamTrackDatabase::class.java)
        helper.createDatabase(DB_NAME, 1).use { db ->
            db.execSQL(
                "INSERT INTO usage_buckets (day, hour, packageName, foregroundMs, sent) " +
                    "VALUES ('2026-11-08', 19, 'com.netflix.ninja', 1000, 1)",
            )
            db.execSQL("INSERT INTO key_buckets (day, hour, keyClass, count, sent) VALUES ('2026-11-08', 19, 'MEDIA', 3, 0)")
            db.execSQL("INSERT INTO screen_buckets (day, hour, screenOnMs, sent) VALUES ('2026-11-08', 19, 5000, 0)")
            db.execSQL("INSERT INTO app_labels (packageName, label) VALUES ('com.netflix.ninja', 'Netflix')")
        }

        helper.runMigrationsAndValidate(DB_NAME, CURRENT_VERSION, true).use { db ->
            assertEquals(1000L, db.singleLong("SELECT foregroundMs FROM usage_buckets"))
            assertEquals(3L, db.singleLong("SELECT count FROM key_buckets"))
            assertEquals(5000L, db.singleLong("SELECT screenOnMs FROM screen_buckets"))
            assertEquals("Netflix", db.singleText("SELECT label FROM app_labels"))
            for (index in listOf("index_usage_buckets_sent", "index_key_buckets_sent", "index_screen_buckets_sent")) {
                assertEquals(index, db.singleText("SELECT name FROM sqlite_master WHERE type = 'index' AND name = '$index'"))
            }
            assertEquals(
                "security_events",
                db.singleText("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'security_events'"),
            )
        }
    }

    @Test
    fun currentVersionHasAnExportedSchemaToValidateAgainst() {
        val database = Room.inMemoryDatabaseBuilder(context, StreamTrackDatabase::class.java).build()
        val version = database.openHelper.readableDatabase.version
        database.close()

        val schema = File(SCHEMA_DIR, "$version.json")
        assertTrue(schema.exists(), "Database version $version has no exported schema at ${schema.path}")
    }

    // Robolectric has no instrumentation registry here, so the helper gets an instrumentation that hands out the app context.
    private fun instrumentation(): Instrumentation {
        val appContext: Context = context
        return object : Instrumentation() {
            override fun getContext(): Context = appContext

            override fun getTargetContext(): Context = appContext
        }
    }

    private fun SupportSQLiteDatabase.singleLong(sql: String): Long =
        query(sql).use { cursor ->
            assertTrue(cursor.moveToFirst(), "No row for $sql")
            cursor.getLong(0)
        }

    private fun SupportSQLiteDatabase.singleText(sql: String): String =
        query(sql).use { cursor ->
            assertTrue(cursor.moveToFirst(), "No row for $sql")
            cursor.getString(0)
        }

    private companion object {
        const val DB_NAME = "migration-test.db"
        const val CURRENT_VERSION = 3
        const val SCHEMA_DIR = "schemas/com.jantursky.streamtracktv.data.db.StreamTrackDatabase"
    }
}
