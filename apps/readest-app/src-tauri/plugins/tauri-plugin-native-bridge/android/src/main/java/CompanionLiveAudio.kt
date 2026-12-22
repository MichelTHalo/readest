package com.readest.native_bridge

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.NoiseSuppressor
import android.os.Process
import android.util.Base64
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

/**
 * Foreground-only, Android PCM audio for the Live API. No recorder file is created.
 * Mic is 16 kHz signed little-endian PCM; Gemini returns 24 kHz PCM.
 * Each instance owns its own buffers and cannot affect a later session.
 */
@SuppressLint("MissingPermission")
internal class CompanionLiveAudio(
    private val onPcm: (String) -> Unit,
    private val onError: () -> Unit
) : AutoCloseable {
    private val running = AtomicBoolean(true)
    private val generation = AtomicInteger()
    private val playbackLock = Any()
    private data class Chunk(val generation: Int, val bytes: ByteArray)
    private val queue = LinkedBlockingQueue<Chunk>(128)
    private val recorder: AudioRecord
    private val player: AudioTrack
    private val echo: AcousticEchoCanceler?
    private val noise: NoiseSuppressor?

    init {
        val recordMin = AudioRecord.getMinBufferSize(
            16000, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT
        )
        val playMin = AudioTrack.getMinBufferSize(
            24000, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT
        )
        require(recordMin > 0 && playMin > 0) { "PCM audio not supported" }
        val r = AudioRecord.Builder()
            .setAudioSource(MediaRecorder.AudioSource.VOICE_COMMUNICATION)
            .setAudioFormat(AudioFormat.Builder()
                .setSampleRate(16000)
                .setChannelMask(AudioFormat.CHANNEL_IN_MONO)
                .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
            .setBufferSizeInBytes(maxOf(recordMin * 2, 6400))
            .build()
        var p: AudioTrack? = null
        var aec: AcousticEchoCanceler? = null
        var ns: NoiseSuppressor? = null
        try {
            check(r.state == AudioRecord.STATE_INITIALIZED)
            val track = AudioTrack.Builder()
                .setAudioAttributes(AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                .setAudioFormat(AudioFormat.Builder()
                    .setSampleRate(24000)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT).build())
                .setBufferSizeInBytes(maxOf(playMin * 2, 9600))
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build()
            p = track
            check(track.state == AudioTrack.STATE_INITIALIZED)
            // Best effort: device-specific echo suppression prevents the AI from
            // hearing itself when the reader uses its speakers.
            aec = runCatching {
                if (AcousticEchoCanceler.isAvailable()) AcousticEchoCanceler.create(r.audioSessionId)
                else null
            }.getOrNull()
            runCatching { aec?.setEnabled(true) }
            ns = runCatching {
                if (NoiseSuppressor.isAvailable()) NoiseSuppressor.create(r.audioSessionId) else null
            }.getOrNull()
            runCatching { ns?.setEnabled(true) }
            r.startRecording()
            check(r.recordingState == AudioRecord.RECORDSTATE_RECORDING)
            track.play()
            recorder = r
            player = track
            echo = aec
            noise = ns
        } catch (e: Exception) {
            runCatching { r.stop() }
            runCatching { aec?.release() }
            runCatching { ns?.release() }
            runCatching { r.release() }
            runCatching { p?.release() }
            throw e
        }
        thread(name = "companion-live-mic", isDaemon = true) { capture() }
        thread(name = "companion-live-playback", isDaemon = true) { playback() }
    }

    private fun capture() {
        try {
            Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
            // 100 ms per event limits WebView bridge overhead.
            val buffer = ByteArray(3200)
            while (running.get()) {
                val count = recorder.read(buffer, 0, buffer.size, AudioRecord.READ_BLOCKING)
                if (count > 0 && running.get()) {
                    onPcm(Base64.encodeToString(buffer, 0, count, Base64.NO_WRAP))
                } else if (count < 0 && running.get()) {
                    throw IllegalStateException("Microphone read failed")
                }
            }
        } catch (_: Exception) {
            if (running.get()) onError()
        } finally {
            runCatching { recorder.stop() }
            runCatching { echo?.release() }
            runCatching { noise?.release() }
            runCatching { recorder.release() }
        }
    }

    private fun playback() {
        try {
            Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
            while (running.get()) {
                val chunk = queue.poll(100, TimeUnit.MILLISECONDS) ?: continue
                var offset = 0
                while (running.get() && offset < chunk.bytes.size && chunk.generation == generation.get()) {
                    val written = synchronized(playbackLock) {
                        if (!running.get() || chunk.generation != generation.get()) 0
                        else player.write(chunk.bytes, offset, chunk.bytes.size - offset, AudioTrack.WRITE_NON_BLOCKING)
                    }
                    if (written < 0) throw IllegalStateException("AudioTrack write failed")
                    if (written == 0) Thread.sleep(8) else offset += written
                }
            }
        } catch (_: Exception) {
            if (running.get()) onError()
        } finally {
            synchronized(playbackLock) {
                runCatching { player.pause() }
                runCatching { player.flush() }
                runCatching { player.release() }
            }
        }
    }

    fun enqueue(data: String): Boolean {
        if (!running.get() || data.isEmpty() || data.length > 256000) return false
        val bytes = Base64.decode(data, Base64.DEFAULT)
        if (bytes.size % 2 != 0) return false
        return queue.offer(Chunk(generation.get(), bytes))
    }

    /** Interrupt ongoing native playback, including audio already queued in AudioTrack. */
    fun flush() {
        synchronized(playbackLock) {
            generation.incrementAndGet()
            queue.clear()
            if (running.get()) {
                player.pause()
                player.flush()
                player.play()
            }
        }
    }

    override fun close() {
        if (!running.getAndSet(false)) return
        queue.clear()
        generation.incrementAndGet()
        runCatching { recorder.stop() } // unblock read; capture thread releases recorder and effects
        synchronized(playbackLock) {
            runCatching { player.pause() }
            runCatching { player.flush() }
        }
    }
}
