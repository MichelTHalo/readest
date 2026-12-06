# Companion voice conversations (Android preview)

## Current milestone
The open-source Readest fork now has a foreground voice conversation panel inside a book's ChatGPT-plan chat. Voice input is transcribed on the phone and sent **as text** through the existing ChatGPT-plan connection. ChatGPT's text response is read aloud by Readest's already bundled Android TTS service. Voice turns use the same assistant-ui thread and per-book conversation history as typed messages.

- No paid speech/voice API, separate audio key, or hosted speech server.
- Tap Voice, then Start Listening. The user must give microphone permission.
- Show interim transcript, send final transcript as a normal user chat message, speak the completed assistant answer.
- Auto-listen again after playback (toggleable), or tap Interrupt and Ask during playback.
- Close voice panel to stop any mic session and TTS playback. Voice doesn't run in the background.
- Never record raw mic audio, and don't capture while the app is not in voice mode.
- The book discussion still requires an authorized ChatGPT plan and connectivity.

## Important openness and privacy boundary
The app glue and UI are open-source. This first adapter invokes **Android's on-device SpeechRecognizer** rather than packaging a speech model ourselves. The installed speech service could be Google/Samsung proprietary. We explicitly require `SpeechRecognizer.createOnDeviceSpeechRecognizer` and do not silently fall back to a cloud STT service; offline language packs may be needed. Audio isn't sent to OpenAI, but recognized text *is* sent to ChatGPT when the user asks.

To use an entirely open-source ASR engine, a subsequent phase can package Sherpa-ONNX + an appropriate licensed small ASR model as an optional downloadable model. That is a separate task: model choice, sizes, licenses, and live-device performance need review.

## Honest limits
- Half-duplex, not GPT-Live's full duplex audio-to-audio session.
- The user can interrupt assistant audio *by pressing a button*; background continuous barge-in is not implemented.
- Speech begins once the assistant has completed its text response, not token-by-token.
- Microphone support depends on installed Android on-device speech services/languages; isn't guaranteed on all devices.
- The text-to-speech voice is controlled by installed Readest/Android voices and can sound less natural than dedicated realtime speech models.
- Only Android ChatGPT-plan mode exposes this UI.
- No separate chat mirror is created in the ChatGPT consumer app.

## Device test plan
1. Build with valid signature, install/update Preview without uninstall.
2. Open a public sample PDF, activate ChatGPT-plan provider, make sure text chat works.
3. Tap Voice; grant Android microphone permission.
4. Ask a question with the mic, confirm it appears in the same conversation history.
5. Hear the spoken answer, verify it stops on Interrupt and Ask, then ask a follow-up.
6. Disable auto-relisten and confirm the mic stays inactive after response.
7. Close voice mode and verify the microphone system indicator switches off.
8. Test English and another installed Android speech language; report unsupported offline packs without crashes.
9. Reopen the book and confirm voice turns remain in the saved conversation.
10. Test lack of network, denied microphone permission, and interrupted/failed AI response without loops.

External speech API pricing: none. ChatGPT-plan text usage and limits still apply.
