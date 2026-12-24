package com.guichaguri.trackplayer.service.player;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.util.Log;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionParameters.AudioOffloadPreferences;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import com.guichaguri.trackplayer.service.models.Track;
import java.io.File;
import java.lang.ref.WeakReference;

// All calls run on MusicBinder's player thread. Keep the user's setup preference
// separate from the temporary selection parameters of the current media item.
@UnstableApi
public final class LxOffload {
    private WeakReference<ExoPlayer> owner = new WeakReference<>(null);
    private AudioOffloadPreferences original;
    private boolean active;
    private String pendingId;
    private String pendingStamp;

    private void attach(ExoPlayer player) {
        if (owner.get() == player) return;
        owner = new WeakReference<>(player);
        original = player.getTrackSelectionParameters().audioOffloadPreferences;
        pendingId = null;
        active = false;
        player.addAudioOffloadListener(new ExoPlayer.AudioOffloadListener() {
            @Override public void onOffloadedPlayback(boolean enabled) {
                if (owner.get() != player) return;
                active = enabled;
                Log.i("LxOffload", "offloadedPlayback=" + enabled);
            }
        });
    }

    private static String stamp(String path) {
        if (path == null) return null;
        File file = new File(path);
        long modified = file.lastModified(), size = file.length();
        return modified > 0 && size > 0 ? modified + ":" + size : null;
    }

    private void select(ExoPlayer player, boolean disable) {
        AudioOffloadPreferences desired = disable ? original.buildUpon()
            .setAudioOffloadMode(AudioOffloadPreferences.AUDIO_OFFLOAD_MODE_DISABLED).build() : original;
        if (!desired.equals(player.getTrackSelectionParameters().audioOffloadPreferences)) {
            player.setTrackSelectionParameters(player.getTrackSelectionParameters().buildUpon()
                .setAudioOffloadPreferences(desired).build());
        }
    }

    public String run(ExoPlayback<?> playback, String action, String value) {
        if (!(playback instanceof LocalPlayback)) return "unsupported";
        ExoPlayer player = ((LocalPlayback) playback).player;
        attach(player);
        SharedPreferences records = playback.context.getSharedPreferences("lx_offload", Context.MODE_PRIVATE);
        if ("select".equals(action)) {
            pendingId = null;
            if (original.audioOffloadMode == AudioOffloadPreferences.AUDIO_OFFLOAD_MODE_DISABLED) return "disabled";
            String path = value.startsWith("file://") ? Uri.parse(value).getPath() : null;
            String saved = path == null ? null : records.getString(path, null);
            boolean hit = saved != null && saved.equals(stamp(path));
            if (saved != null && !hit) records.edit().remove(path).apply();
            select(player, hit);
            return hit ? "remembered" : "enabled";
        }

        Track track = playback.getCurrentTrack();
        if (track == null || !value.equals(track.originalItem.getString("id")) ||
                track.uri == null || !"file".equals(track.uri.getScheme())) return "stale";
        String path = track.uri.getPath();
        if ("confirm".equals(action)) {
            if (!value.equals(pendingId) || !player.isPlaying() || active) return "unconfirmed";
            pendingId = null;
            if (pendingStamp == null || !pendingStamp.equals(stamp(path))) return "changed";
            records.edit().putString(path, pendingStamp).apply();
            return "saved";
        }
        if (!"retry".equals(action) || !player.getPlayWhenReady() ||
                player.getPlaybackState() != Player.STATE_BUFFERING || player.getCurrentPosition() != 0 ||
                player.getDuration() <= 0 || player.getBufferedPosition() < player.getDuration()) return "stale";

        boolean enabled = player.getTrackSelectionParameters().audioOffloadPreferences.audioOffloadMode
            != AudioOffloadPreferences.AUDIO_OFFLOAD_MODE_DISABLED;
        boolean wasActive = active;
        // Stop, reselect and prepare atomically so a queued pause/skip always wins.
        playback.stop();
        if (enabled) {
            select(player, true);
            pendingId = value;
            pendingStamp = stamp(path);
        }
        playback.play();
        return enabled ? (wasActive ? "fallback-active" : "fallback") : "restart";
    }
}
