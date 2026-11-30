package com.jantursky.streamtracktv

import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.appcompat.app.AppCompatActivity
import com.jantursky.streamtracktv.ui.StreamTrackRoot

// AppCompatActivity so the in-app language picker works below Android 13 too.
class MainActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val graph = (application as StreamTrackApplication).graph.ui
        setContent { StreamTrackRoot(graph) }
    }
}
