# PROJECT_MANIFEST.md — AeroSpeak AI (`aero-speak-english`)

## Live Architecture & File Tree
- `src/App.tsx`: 16:9 Zero-Scrollbar Ecosystem Game-HUD (`40%` Kokoro Live Stage / `60%` Bento Box + Carousel, On-Hover Guide Zone, `[F10]` portfolio exit, EN/VI, API Key & Modals).
- `src/components/KokoroStage.tsx`: Context-aware stick-figure live stage (`drawHero` female/male, `renderMoodOverlay`, 6 aviation/travel scenes, `speakBalancedText` + 2-line gold karaoke subtitle bar).
- `src/curatedTopics.ts`: Curated aviation, travel, daily fluency, IELTS Part 1–3, and interview topic bank (`en`/`vi`).
- `src/translations.ts`: Bilingual (`en`/`vi`) UI & examiner copy.
- `src/types.ts`: Core TypeScript interfaces (`UserSettings`, `DynamicTopic`, `EvaluationReport`, `ChatMessage`).
- `src/utils/audio.ts`: Gemini TTS WAV playback (`soundManager`, `requestTTS`) and Web Speech Recognition helper.
- `src/components/ApiKeyModal.tsx`, `EvaluationModal.tsx`, `MockTestModal.tsx`, `GuideModal.tsx`: Preserved Gemini API key, 4-pillar Band evaluation, timed Mock Test, and Guide modals.
- `src/index.css`: Tailwind v4 + 60fps CSS keyframes for Kokoro breathing, speaking arm, radar sweep, cloud drift, and equalizer bars.

## Asset vs. Procedural Rendering Matrix
| Entity | Rendering Pipeline | Status |
| :--- | :--- | :--- |
| Kokoro Crew Avatar (Female/Male) | Procedural Vector SVG (`drawHero`, `preserveAspectRatio="xMidYMid meet"`) | Complete |
| 6 Aviation/Travel Backdrops | Procedural Vector SVG (`cockpit`, `tower`, `cabin`, `check_in`, `emergency`, `customs`) | Complete |
| Mood & Audio Overlays | Procedural Vector SVG + CSS 60fps keyframes (`renderMoodOverlay`) | Complete |
| UI Icons | `lucide-react` | Complete |

## Open Bugs & Softlock Tracker
- None open. Deterministic watchdog timers guard all TTS/speechSynthesis playback states.

## Build History
- **2026-12-07:** Upgraded to 2027 Ecosystem Game-HUD standard with `KokoroStage.tsx`, 40/60 Bento + Carousel layout, zero-scrollbar `100vh` viewport, and Below-Menu On-Hover Guide Zone. `npx tsc --noEmit` & `npm run build` passed (0 errors).
