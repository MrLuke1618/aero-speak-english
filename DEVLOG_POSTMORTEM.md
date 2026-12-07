# DEVLOG_POSTMORTEM.md — AeroSpeak AI

## `[ERR-01] Static Hosting TTS & Unbounded Scrollable Chat Panels`
- **Visual Symptom / What Broke:** Traditional scrollable chat columns overflowed `620px`-tall embedded portfolio iframes, and `/api/tts` calls failed silently when served as a static bundle without a Node backend.
- **Why It Happened:** Unconstrained `min-h-screen` flex layouts relied on page scrollbars, and TTS playback had no browser `speechSynthesis` fallback or deterministic word-highlight timer.
- **Human Architectural Fix:** Rebuilt `src/App.tsx` as a strict `h-screen w-screen overflow-hidden` 40/60 Bento + Carousel HUD, added `KokoroStage.tsx` with `preserveAspectRatio="xMidYMid meet"`, and implemented `speakBalancedText(text, lang)` with Gemini TTS -> Web Speech API fallback and deterministic watchdog cleanup.
- **Devlog Video Hook / B-Roll Note:** Show side-by-side before/after of the old scrolling chat vs. the 16:9 Kokoro cockpit HUD reacting live to aviation scenarios and karaoke word highlighting.
