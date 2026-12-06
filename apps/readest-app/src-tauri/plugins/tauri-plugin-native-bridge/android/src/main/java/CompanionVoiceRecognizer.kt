package com.readest.native_bridge

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import java.util.Locale

/**
 * Foreground, on-device speech recognition for Readest Companion.
 *
 * Uses Android's on-device recognition service when available. That service
 * may be supplied by Google or the phone vendor; it is free but NOT itself
 * guaranteed open-source. The adapter can later be replaced with Sherpa-ONNX.
 *
 * No background microphone, recording files, or automatic cloud fallback.
 * All calls (including close()) must occur on the Android main thread.
 */
internal class CompanionVoiceRecognizer(
    private val activity: Activity,
    private val emit: (type: String, text: String?) -> Unit,
) {
    private var recognizer: SpeechRecognizer? = null
    private var generation = 0

    fun start(language: String): Boolean {
        close()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
            !SpeechRecognizer.isOnDeviceRecognitionAvailable(activity)) {
            emit("error", "On-device speech recognition is not available. Install an offline speech pack or use keyboard dictation.")
            return false
        }

        val token = ++generation
        val sr = SpeechRecognizer.createOnDeviceSpeechRecognizer(activity)
        recognizer = sr
        sr.setRecognitionListener(object : RecognitionListener {
            private fun isCurrent(): Boolean = token == generation

            override fun onReadyForSpeech(params: Bundle?) {
                if (isCurrent()) emit("listening", null)
            }
            override fun onBeginningOfSpeech() {
                if (isCurrent()) emit("speaking-input", null)
            }
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {
                if (isCurrent()) emit("processing", null)
            }
            override fun onError(error: Int) {
                if (!isCurrent()) return
                val friendly = when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT ->
                        "No speech detected. Tap the microphone to try again."
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ->
                        "Microphone permission is required for voice chat."
                    SpeechRecognizer.ERROR_RECOGNIZER_BUSY ->
                        "Speech recognition is busy. Tap the microphone again."
                    else -> "Speech recognition error $error. Please retry."
                }
                finish(token)
                emit("error", friendly)
            }
            override fun onResults(results: Bundle?) {
                if (!isCurrent()) return
                val recognized = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    ?.firstOrNull()?.trim().orEmpty()
                finish(token)
                if (recognized.isEmpty()) emit("error", "No words detected.")
                else emit("final", recognized)
            }
            override fun onPartialResults(partialResults: Bundle?) {
                if (!isCurrent()) return
                val partial = partialResults
                    ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    ?.firstOrNull()?.trim().orEmpty()
                if (partial.isNotBlank()) emit("partial", partial)
            }
            override fun onEvent(eventType: Int, params: Bundle?) {}
        })

        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            .putExtra(RecognizerIntent.EXTRA_LANGUAGE,
                language.ifBlank { Locale.getDefault().toLanguageTag() })
        try {
            sr.startListening(intent)
            return true
        } catch (_: Exception) {
            finish(token)
            emit("error", "Could not start the on-device recognizer.")
            return false
        }
    }

    private fun finish(token: Int) {
        if (token != generation) return
        val old = recognizer
        recognizer = null
        ++generation
        // destroy() is needed after a completed recognition before starting again.
        old?.destroy()
    }

    fun close() {
        ++generation
        val old = recognizer
        recognizer = null
        try { old?.cancel() } catch (_: Exception) {}
        old?.destroy()
    }
}
