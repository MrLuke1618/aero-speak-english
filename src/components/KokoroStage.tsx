import React, { useMemo } from 'react';
import { AppLanguage, SubMode } from '../types';
import { requestTTS, soundManager } from '../utils/audio';

export type KokoroMood = 'idle' | 'speaking' | 'loading' | 'correct' | 'wrong';
export type AviationScene =
  | 'cockpit'
  | 'tower'
  | 'cabin'
  | 'check_in'
  | 'emergency'
  | 'customs';
export type KokoroGender = 'female' | 'male';

export const SCENE_META: Record<
  AviationScene,
  { en: string; vi: string; code: string }
> = {
  cockpit: { en: 'Flight Deck', vi: 'Buồng Lái', code: 'FLT-DECK' },
  tower: { en: 'ATC Tower', vi: 'Đài Không Lưu', code: 'ATC-RADAR' },
  cabin: { en: 'Cabin View', vi: 'Khoang Khách', code: 'CABIN-ALT' },
  check_in: { en: 'Terminal Gate', vi: 'Cổng Sân Bay', code: 'TERM-GATE' },
  emergency: { en: 'Mayday Alert', vi: 'Tín Hiệu Khẩn', code: 'EMRG-COM' },
  customs: { en: 'Border & Passport', vi: 'Hải Quan', code: 'IMM-STAMP' },
};

export function inferAviationScene(
  subMode: SubMode,
  topicTitle = ''
): AviationScene {
  const lower = topicTitle.toLowerCase();
  if (lower.includes('passport') || lower.includes('customs') || lower.includes('border') || lower.includes('hotel')) {
    return 'customs';
  }
  if (lower.includes('airport') || lower.includes('transit') || lower.includes('flight') || lower.includes('check')) {
    return 'check_in';
  }
  if (lower.includes('crisis') || lower.includes('anxiety') || lower.includes('nervous') || lower.includes('emergency')) {
    return 'emergency';
  }
  switch (subMode) {
    case 'travel_survival':
      return 'check_in';
    case 'coffee_chat':
    case 'ielts_part1':
      return 'cabin';
    case 'opinion_builder':
    case 'ielts_part3':
    case 'business_pitch':
      return 'tower';
    case 'job_interview':
    case 'strict_job_interview':
    case 'full_ielts_mock':
    case 'ielts_part2':
      return 'cockpit';
    case 'anxiety_tips':
      return 'emergency';
    default:
      return 'cockpit';
  }
}

/**
 * Splits spoken text into 2 visually balanced lines without leaving awkward 1-word orphans.
 */
export function splitBalancedLines(rawText: string): [string, string] {
  const clean = (rawText || '').replace(/\s+/g, ' ').trim();
  if (!clean) return ['Ready for flight briefing.', 'Press Speak or type your response.'];

  // Cap overly long text for crisp 2-line subtitle display
  const words = clean.split(' ');
  const displayWords = words.length > 26 ? [...words.slice(0, 25), '...'] : words;

  if (displayWords.length <= 3) {
    return [displayWords.join(' '), ''];
  }

  const joined = displayWords.join(' ');
  const targetMid = joined.length / 2;
  let bestIdx = Math.ceil(displayWords.length / 2);
  let bestDiff = Infinity;

  let runningLen = 0;
  for (let i = 0; i < displayWords.length - 1; i++) {
    runningLen += displayWords[i].length + (i > 0 ? 1 : 0);
    // Avoid 1-word orphans on either side when >= 4 words
    if (i === 0 || i === displayWords.length - 2) continue;
    const diff = Math.abs(runningLen - targetMid);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i + 1;
    }
  }

  return [
    displayWords.slice(0, bestIdx).join(' '),
    displayWords.slice(bestIdx).join(' '),
  ];
}

export interface SpeakBalancedOptions {
  voice?: string;
  rate?: number;
  onWordChange?: (wordIndex: number) => void;
  onStart?: () => void;
  onEnd?: () => void;
}

/**
 * Plays spoken text via Gemini TTS (with Web Speech API fallback) and drives
 * deterministic word-by-word karaoke highlighting + watchdog cleanup.
 */
export async function speakBalancedText(
  text: string,
  lang: AppLanguage,
  options: SpeakBalancedOptions = {}
): Promise<() => void> {
  const { voice = 'Kore', rate = 1.0, onWordChange, onStart, onEnd } = options;
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (!clean) {
    onEnd?.();
    return () => {};
  }

  const words = clean.split(' ');
  let cancelled = false;
  let wordTimer: number | null = null;
  let watchdogTimer: number | null = null;

  const cleanup = () => {
    if (cancelled) return;
    cancelled = true;
    if (wordTimer !== null) window.clearInterval(wordTimer);
    if (watchdogTimer !== null) window.clearTimeout(watchdogTimer);
    soundManager.stop();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore browser speechSynthesis cancel errors
      }
    }
    onWordChange?.(-1);
    onEnd?.();
  };

  onStart?.();
  onWordChange?.(0);

  // Estimate per-word duration (~340ms at 1.0x)
  const msPerWord = Math.max(150, Math.round(340 / Math.max(0.6, rate)));
  const totalEstMs = Math.max(1500, words.length * msPerWord + 1200);

  let currentIdx = 0;
  wordTimer = window.setInterval(() => {
    if (cancelled) return;
    currentIdx += 1;
    if (currentIdx < words.length) {
      onWordChange?.(currentIdx);
    }
  }, msPerWord);

  watchdogTimer = window.setTimeout(() => {
    cleanup();
  }, totalEstMs + 4000);

  // 1. Try Gemini TTS backend
  const audioBase64 = await requestTTS(clean, voice);
  if (cancelled) return cleanup;

  if (audioBase64) {
    const audio = soundManager.playBase64Wav(audioBase64, () => {
      cleanup();
    });
    audio.playbackRate = rate;
    return cleanup;
  }

  // 2. Fallback to browser Web Speech API
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.lang = lang === 'vi' && /[\u00C0-\u1EF9]/.test(clean) ? 'vi-VN' : 'en-US';
      utterance.rate = rate;

      utterance.onboundary = (event: SpeechSynthesisEvent) => {
        if (cancelled || event.name !== 'word') return;
        const prefix = clean.slice(0, event.charIndex).trim();
        const idx = prefix ? prefix.split(/\s+/).length : 0;
        currentIdx = Math.min(words.length - 1, idx);
        onWordChange?.(currentIdx);
      };

      utterance.onend = () => {
        cleanup();
      };

      utterance.onerror = () => {
        cleanup();
      };

      window.speechSynthesis.speak(utterance);
      return cleanup;
    } catch {
      // Fall through to timer-only subtitle progression
    }
  }

  // 3. Deterministic silent fallback if no audio engine is available
  window.setTimeout(() => {
    cleanup();
  }, totalEstMs);

  return cleanup;
}

function renderSceneBackdrop(scene: AviationScene, mood: KokoroMood) {
  const accent =
    mood === 'correct'
      ? '#34d399'
      : mood === 'wrong'
        ? '#f43f5e'
        : scene === 'emergency'
          ? '#f59e0b'
          : '#38bdf8';

  switch (scene) {
    case 'cockpit':
      return (
        <g>
          {/* Cockpit windshield */}
          <path
            d="M 40 30 L 380 30 L 400 135 L 20 135 Z"
            fill="#0b1526"
            stroke="#1e293b"
            strokeWidth="3"
          />
          {/* Horizon line & stars */}
          <line x1="25" y1="98" x2="395" y2="98" stroke="#1e3a5f" strokeWidth="1.5" strokeDasharray="6 4" />
          <circle cx="85" cy="56" r="1.5" fill="#94a3b8" opacity="0.7" />
          <circle cx="325" cy="64" r="2" fill="#38bdf8" opacity="0.6" />
          <circle cx="150" cy="48" r="1.2" fill="#e2e8f0" opacity="0.5" />
          {/* Attitude Indicator (Artificial Horizon) */}
          <g transform="translate(76, 175)">
            <circle cx="0" cy="0" r="28" fill="#0f172a" stroke="#334155" strokeWidth="2.5" />
            <clipPath id="cockpit-horizon-clip">
              <circle cx="0" cy="0" r="24" />
            </clipPath>
            <g clipPath="url(#cockpit-horizon-clip)">
              <rect x="-26" y="-26" width="52" height="26" fill="#0284c7" opacity="0.55" />
              <rect x="-26" y="0" width="52" height="26" fill="#92400e" opacity="0.6" />
              <line x1="-26" y1="0" x2="26" y2="0" stroke="#e2e8f0" strokeWidth="1.5" />
            </g>
            <path d="M -10 0 L -4 0 L 0 4 L 4 0 L 10 0" fill="none" stroke="#fbbf24" strokeWidth="2" />
          </g>
          {/* Altimeter / Airspeed gauge */}
          <g transform="translate(344, 175)">
            <circle cx="0" cy="0" r="28" fill="#0f172a" stroke="#334155" strokeWidth="2.5" />
            <circle cx="0" cy="0" r="20" fill="none" stroke="#1e293b" strokeWidth="1" strokeDasharray="3 3" />
            <line x1="0" y1="0" x2="12" y2="-11" stroke={accent} strokeWidth="2.2" strokeLinecap="round" />
            <circle cx="0" cy="0" r="3" fill="#e2e8f0" />
            <text x="0" y="15" textAnchor="middle" fill="#64748b" fontSize="7" fontFamily="monospace">
              ALT 32K
            </text>
          </g>
        </g>
      );

    case 'tower':
      return (
        <g>
          {/* Night sky & runway lights */}
          <line x1="20" y1="224" x2="400" y2="224" stroke="#1e293b" strokeWidth="2" />
          <circle cx="65" cy="224" r="2.5" fill="#34d399" />
          <circle cx="105" cy="224" r="2.5" fill="#34d399" />
          <circle cx="315" cy="224" r="2.5" fill="#f59e0b" />
          <circle cx="355" cy="224" r="2.5" fill="#f59e0b" />
          {/* ATC Radar Scope */}
          <g transform="translate(82, 92)">
            <circle cx="0" cy="0" r="44" fill="#05131f" stroke="#10b981" strokeWidth="1.8" opacity="0.9" />
            <circle cx="0" cy="0" r="29" fill="none" stroke="#10b981" strokeWidth="0.8" opacity="0.45" />
            <circle cx="0" cy="0" r="14" fill="none" stroke="#10b981" strokeWidth="0.8" opacity="0.45" />
            <line x1="-44" y1="0" x2="44" y2="0" stroke="#10b981" strokeWidth="0.6" opacity="0.35" />
            <line x1="0" y1="-44" x2="0" y2="44" stroke="#10b981" strokeWidth="0.6" opacity="0.35" />
            <g className="animate-kokoro-radar">
              <path d="M 0 0 L 0 -42 A 42 42 0 0 1 28 -31 Z" fill="#10b981" opacity="0.22" />
              <line x1="0" y1="0" x2="0" y2="-42" stroke="#34d399" strokeWidth="1.8" />
            </g>
            <circle cx="16" cy="-14" r="2.5" fill="#fbbf24" />
          </g>
          {/* Radio Waves right side */}
          <g transform="translate(340, 88)" opacity="0.75">
            <path d="M -10 -12 A 16 16 0 0 1 -10 12" fill="none" stroke="#38bdf8" strokeWidth="2" strokeLinecap="round" />
            <path d="M -2 -20 A 26 26 0 0 1 -2 20" fill="none" stroke="#38bdf8" strokeWidth="1.8" strokeLinecap="round" opacity="0.7" />
            <path d="M 7 -28 A 36 36 0 0 1 7 28" fill="none" stroke="#38bdf8" strokeWidth="1.5" strokeLinecap="round" opacity="0.4" />
            <rect x="-24" y="-8" width="8" height="32" rx="2" fill="#1e293b" stroke="#475569" strokeWidth="1.5" />
          </g>
        </g>
      );

    case 'cabin':
      return (
        <g>
          {/* Airplane oval window left */}
          <g transform="translate(86, 108)">
            <rect x="-36" y="-50" width="72" height="100" rx="34" fill="#0c2d48" stroke="#334155" strokeWidth="4" />
            <g className="animate-kokoro-cloud">
              <ellipse cx="-6" cy="-10" rx="20" ry="9" fill="#e2e8f0" opacity="0.35" />
              <ellipse cx="10" cy="14" rx="22" ry="8" fill="#cbd5e1" opacity="0.28" />
            </g>
          </g>
          {/* Airplane oval window right */}
          <g transform="translate(334, 108)">
            <rect x="-36" y="-50" width="72" height="100" rx="34" fill="#0c2d48" stroke="#334155" strokeWidth="4" />
            <g className="animate-kokoro-cloud">
              <ellipse cx="4" cy="-14" rx="18" ry="8" fill="#e2e8f0" opacity="0.35" />
              <ellipse cx="-8" cy="18" rx="20" ry="7" fill="#cbd5e1" opacity="0.28" />
            </g>
          </g>
          {/* Cabin ceiling light strip */}
          <line x1="70" y1="22" x2="350" y2="22" stroke="#38bdf8" strokeWidth="2" opacity="0.45" />
        </g>
      );

    case 'check_in':
      return (
        <g>
          {/* Departure Board */}
          <g transform="translate(46, 38)">
            <rect x="0" y="0" width="132" height="58" rx="6" fill="#0f172a" stroke="#334155" strokeWidth="2" />
            <text x="10" y="18" fill="#fbbf24" fontSize="9" fontFamily="monospace" fontWeight="bold">
              DEPARTURES
            </text>
            <text x="10" y="34" fill="#34d399" fontSize="8" fontFamily="monospace">
              NH802 TOKYO  GATE 14
            </text>
            <text x="10" y="48" fill="#94a3b8" fontSize="8" fontFamily="monospace">
              BA214 LONDON ON TIME
            </text>
          </g>
          {/* Rolling Suitcase */}
          <g transform="translate(328, 146)">
            <rect x="10" y="-26" width="16" height="28" rx="2" fill="none" stroke="#64748b" strokeWidth="2.5" />
            <rect x="0" y="0" width="36" height="54" rx="6" fill="#1e293b" stroke="#38bdf8" strokeWidth="2" />
            <line x1="10" y1="10" x2="10" y2="44" stroke="#334155" strokeWidth="2" />
            <line x1="26" y1="10" x2="26" y2="44" stroke="#334155" strokeWidth="2" />
            <circle cx="8" cy="58" r="4" fill="#94a3b8" />
            <circle cx="28" cy="58" r="4" fill="#94a3b8" />
          </g>
        </g>
      );

    case 'emergency':
      return (
        <g>
          {/* Amber Beacon */}
          <g transform="translate(210, 34)">
            <circle cx="0" cy="0" r="24" fill="#f59e0b" opacity="0.14" />
            <path d="M -12 8 L -8 -10 L 8 -10 L 12 8 Z" fill="#f59e0b" opacity="0.85" />
            <rect x="-16" y="8" width="32" height="6" rx="2" fill="#334155" />
          </g>
          {/* Caution Telemetry */}
          <g transform="translate(46, 152)">
            <rect x="0" y="0" width="76" height="54" rx="6" fill="#18120b" stroke="#f59e0b" strokeWidth="1.5" opacity="0.8" />
            <text x="8" y="16" fill="#fbbf24" fontSize="8" fontFamily="monospace" fontWeight="bold">
              SQUAWK 7700
            </text>
            <polyline
              points="8,38 20,38 26,24 34,44 42,32 52,38 68,38"
              fill="none"
              stroke="#f59e0b"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </g>
        </g>
      );

    case 'customs':
      return (
        <g>
          {/* Wireframe Globe */}
          <g transform="translate(86, 102)" opacity="0.8">
            <circle cx="0" cy="0" r="36" fill="#091526" stroke="#38bdf8" strokeWidth="1.6" />
            <ellipse cx="0" cy="0" rx="16" ry="36" fill="none" stroke="#38bdf8" strokeWidth="1" opacity="0.6" />
            <line x1="-36" y1="0" x2="36" y2="0" stroke="#38bdf8" strokeWidth="1" opacity="0.6" />
            <line x1="-30" y1="-18" x2="30" y2="-18" stroke="#38bdf8" strokeWidth="0.8" opacity="0.4" />
            <line x1="-30" y1="18" x2="30" y2="18" stroke="#38bdf8" strokeWidth="0.8" opacity="0.4" />
          </g>
          {/* Passport Stamp Badge */}
          <g transform="translate(332, 92) rotate(-12)">
            <rect x="-34" y="-20" width="68" height="40" rx="5" fill="none" stroke="#34d399" strokeWidth="2.2" strokeDasharray="4 2" />
            <text x="0" y="-2" textAnchor="middle" fill="#34d399" fontSize="8.5" fontFamily="monospace" fontWeight="bold">
              PASSPORT
            </text>
            <text x="0" y="11" textAnchor="middle" fill="#34d399" fontSize="8" fontFamily="monospace">
              CLEARED
            </text>
          </g>
        </g>
      );
  }
}

function drawHero(gender: KokoroGender, mood: KokoroMood) {
  const strokeColor =
    mood === 'correct'
      ? '#6ee7b7'
      : mood === 'wrong'
        ? '#fda4af'
        : '#f8fafc';
  const uniformColor = gender === 'female' ? '#10b981' : '#38bdf8';
  const isSpeaking = mood === 'speaking';
  const isCorrect = mood === 'correct';
  const isWrong = mood === 'wrong';
  const isLoading = mood === 'loading';

  const bodyAnimClass = isCorrect
    ? 'animate-kokoro-bounce'
    : 'animate-kokoro-breathe';

  return (
    <g transform="translate(210, 134)">
      <g className={bodyAnimClass}>
      {/* Floor shadow */}
      <ellipse cx="0" cy="86" rx="34" ry="7" fill="#000000" opacity="0.45" />

      {/* Legs */}
      <line x1="-10" y1="42" x2="-14" y2="82" stroke={strokeColor} strokeWidth="4.2" strokeLinecap="round" />
      <line x1="10" y1="42" x2="14" y2="82" stroke={strokeColor} strokeWidth="4.2" strokeLinecap="round" />

      {/* Torso / Uniform Jacket */}
      <path
        d={
          gender === 'female'
            ? 'M -15 -4 L 15 -4 L 18 44 L -18 44 Z'
            : 'M -18 -4 L 18 -4 L 15 44 L -15 44 Z'
        }
        fill="#0f172a"
        stroke={strokeColor}
        strokeWidth="3.5"
        strokeLinejoin="round"
      />

      {/* Aviation Scarf (female) or Tie (male) */}
      {gender === 'female' ? (
        <path
          d="M -10 -4 Q 0 6 10 -4 L 6 12 L 0 6 L -6 12 Z"
          fill={uniformColor}
        />
      ) : (
        <path d="M -3 -3 L 3 -3 L 5 20 L 0 26 L -5 20 Z" fill={uniformColor} />
      )}

      {/* Left Arm */}
      {isCorrect ? (
        <path
          d="M -16 2 Q -36 -18 -34 -38"
          fill="none"
          stroke={strokeColor}
          strokeWidth="4"
          strokeLinecap="round"
        />
      ) : isLoading ? (
        <path
          d="M -16 2 Q -28 18 -12 24"
          fill="none"
          stroke={strokeColor}
          strokeWidth="4"
          strokeLinecap="round"
        />
      ) : (
        <path
          d="M -16 2 Q -28 22 -22 40"
          fill="none"
          stroke={strokeColor}
          strokeWidth="4"
          strokeLinecap="round"
        />
      )}

      {/* Right Arm (animates when speaking) */}
      <g className={isSpeaking ? 'animate-kokoro-speak-arm' : ''}>
        {isCorrect ? (
          <path
            d="M 16 2 Q 36 -18 34 -38"
            fill="none"
            stroke={strokeColor}
            strokeWidth="4"
            strokeLinecap="round"
          />
        ) : isSpeaking ? (
          <path
            d="M 16 2 Q 34 -4 38 -20"
            fill="none"
            stroke={strokeColor}
            strokeWidth="4"
            strokeLinecap="round"
          />
        ) : isLoading ? (
          <path
            d="M 16 2 Q 30 -12 14 -20"
            fill="none"
            stroke={strokeColor}
            strokeWidth="4"
            strokeLinecap="round"
          />
        ) : (
          <path
            d="M 16 2 Q 28 22 22 40"
            fill="none"
            stroke={strokeColor}
            strokeWidth="4"
            strokeLinecap="round"
          />
        )}
      </g>

      {/* Head */}
      <circle cx="0" cy="-34" r="24" fill="#0f172a" stroke={strokeColor} strokeWidth="3.8" />

      {/* Hair Variants */}
      {gender === 'female' ? (
        <g>
          <path
            d="M -24 -34 C -24 -58 24 -58 24 -34 C 16 -46 -16 -46 -24 -34 Z"
            fill={uniformColor}
          />
          <circle cx="23" cy="-42" r="7" fill={uniformColor} />
        </g>
      ) : (
        <path
          d="M -23 -38 C -20 -60 20 -60 23 -38 C 12 -48 -10 -48 -23 -38 Z"
          fill={uniformColor}
        />
      )}

      {/* ATC Headset Boom Mic */}
      <path d="M -24 -34 L -24 -24 Q -24 -16 -6 -16" fill="none" stroke="#94a3b8" strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="-25" cy="-34" r="4.5" fill="#334155" stroke="#94a3b8" strokeWidth="1.5" />

      {/* Eyes */}
      {isCorrect ? (
        <g stroke={strokeColor} strokeWidth="2.5" fill="none" strokeLinecap="round">
          <path d="M -11 -35 Q -8 -40 -5 -35" />
          <path d="M 5 -35 Q 8 -40 11 -35" />
        </g>
      ) : isWrong ? (
        <g stroke="#fda4af" strokeWidth="2.3" strokeLinecap="round">
          <line x1="-11" y1="-38" x2="-6" y2="-33" />
          <line x1="-6" y1="-38" x2="-11" y2="-33" />
          <line x1="6" y1="-38" x2="11" y2="-33" />
          <line x1="11" y1="-38" x2="6" y2="-33" />
        </g>
      ) : (
        <g fill={strokeColor}>
          <circle cx="-8" cy="-35" r="2.6" />
          <circle cx="8" cy="-35" r="2.6" />
        </g>
      )}

      {/* Mouth */}
      {isSpeaking ? (
        <ellipse cx="0" cy="-21" rx="6" ry="4.5" fill={uniformColor} />
      ) : isWrong ? (
        <path d="M -7 -19 Q 0 -24 7 -19" fill="none" stroke="#fda4af" strokeWidth="2.4" strokeLinecap="round" />
      ) : (
        <path d="M -7 -22 Q 0 -16 7 -22" fill="none" stroke={strokeColor} strokeWidth="2.4" strokeLinecap="round" />
      )}
      </g>
    </g>
  );
}

function renderMoodOverlay(mood: KokoroMood) {
  switch (mood) {
    case 'speaking':
      return (
        <g transform="translate(210, 42)">
          {[-14, -7, 0, 7, 14].map((x, idx) => (
            <rect
              key={x}
              x={x - 2}
              y={-12}
              width="4"
              height="18"
              rx="2"
              fill="#fbbf24"
              className="animate-kokoro-eq"
              style={{ animationDelay: `${idx * 90}ms` }}
            />
          ))}
        </g>
      );

    case 'loading':
      return (
        <g transform="translate(210, 40)">
          <circle cx="-12" cy="0" r="3.5" fill="#38bdf8" className="animate-pulse" />
          <circle cx="0" cy="0" r="3.5" fill="#34d399" className="animate-pulse" style={{ animationDelay: '150ms' }} />
          <circle cx="12" cy="0" r="3.5" fill="#38bdf8" className="animate-pulse" style={{ animationDelay: '300ms' }} />
        </g>
      );

    case 'correct':
      return (
        <g>
          <path d="M 152 68 L 156 76 L 164 80 L 156 84 L 152 92 L 148 84 L 140 80 L 148 76 Z" fill="#fbbf24" />
          <path d="M 268 74 L 271 80 L 277 83 L 271 86 L 268 92 L 265 86 L 259 83 L 265 80 Z" fill="#34d399" />
        </g>
      );

    case 'wrong':
      return (
        <g transform="translate(252, 74)">
          <circle cx="0" cy="0" r="11" fill="#f43f5e" opacity="0.22" stroke="#f43f5e" strokeWidth="1.5" />
          <text x="0" y="4" textAnchor="middle" fill="#fda4af" fontSize="13" fontWeight="bold">
            !
          </text>
        </g>
      );

    case 'idle':
    default:
      return null;
  }
}

interface KokoroStageProps {
  scene: AviationScene;
  mood: KokoroMood;
  gender: KokoroGender;
  subtitleText: string;
  activeWordIndex: number;
  language: AppLanguage;
  onSelectScene?: (scene: AviationScene) => void;
  onToggleGender?: () => void;
}

export const KokoroStage: React.FC<KokoroStageProps> = ({
  scene,
  mood,
  gender,
  subtitleText,
  activeWordIndex,
  language,
  onSelectScene,
  onToggleGender,
}) => {
  const [line1, line2] = useMemo(
    () => splitBalancedLines(subtitleText),
    [subtitleText]
  );

  const line1Words = useMemo(() => (line1 ? line1.split(' ') : []), [line1]);
  const line2Words = useMemo(() => (line2 ? line2.split(' ') : []), [line2]);

  const moodLabel: Record<KokoroMood, { en: string; vi: string; color: string }> = {
    idle: { en: 'STANDBY', vi: 'SẴN SÀNG', color: 'text-emerald-300 border-emerald-500/30 bg-emerald-500/10' },
    speaking: { en: 'TRANSMITTING', vi: 'ĐANG NÓI', color: 'text-amber-300 border-amber-500/40 bg-amber-500/15' },
    loading: { en: 'ANALYZING', vi: 'ĐANG PHÂN TÍCH', color: 'text-sky-300 border-sky-500/40 bg-sky-500/15' },
    correct: { en: 'CLEARED', vi: 'CHUẨN XÁC', color: 'text-emerald-300 border-emerald-400/50 bg-emerald-500/20' },
    wrong: { en: 'RETRY CUE', vi: 'THỬ LẠI', color: 'text-rose-300 border-rose-500/40 bg-rose-500/15' },
  };

  const sceneKeys: AviationScene[] = [
    'cockpit',
    'tower',
    'cabin',
    'check_in',
    'emergency',
    'customs',
  ];

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-[#0d121d] border border-[#1f293d] rounded-xl overflow-hidden shadow-2xl">
      {/* Top Scene & Mood Strip */}
      <div className="flex items-center justify-between px-3 py-2 bg-[#111827] border-b border-[#1f293d] shrink-0 gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-sky-500/10 border border-sky-500/30 text-sky-300 font-mono text-[11px] font-semibold">
            <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-pulse" />
            {SCENE_META[scene].code}
          </span>
          <span className="text-xs font-medium text-zinc-300 truncate">
            {language === 'vi' ? SCENE_META[scene].vi : SCENE_META[scene].en}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onToggleGender && (
            <button
              type="button"
              onClick={onToggleGender}
              data-guide={
                language === 'vi'
                  ? 'Chuyển đổi nhân vật Kokoro giữa phi công nữ và nam.'
                  : 'Switch the Kokoro stick-figure crew avatar between female and male.'
              }
              className="px-2 py-0.5 rounded bg-[#182133] hover:bg-[#222f47] border border-[#2a3852] text-zinc-200 text-xs font-mono transition-colors cursor-pointer"
            >
              {gender === 'female' ? '♀ KOKORO' : '♂ CAPTAIN'}
            </button>
          )}
          <span
            className={`px-2 py-0.5 rounded border font-mono text-[11px] font-semibold ${moodLabel[mood].color}`}
          >
            {language === 'vi' ? moodLabel[mood].vi : moodLabel[mood].en}
          </span>
        </div>
      </div>

      {/* Centered Stick-Figure Live Stage */}
      <div className="relative flex-1 min-h-0 flex items-center justify-center bg-gradient-to-b from-[#090e18] via-[#0c1322] to-[#0a0f1a] p-2">
        <svg
          viewBox="0 0 420 250"
          preserveAspectRatio="xMidYMid meet"
          className="w-full h-full max-h-full select-none"
          role="img"
          aria-label={`Kokoro ${SCENE_META[scene].en} stage (${mood})`}
        >
          {renderSceneBackdrop(scene, mood)}
          {drawHero(gender, mood)}
          {renderMoodOverlay(mood)}
        </svg>

        {/* Compact Scene Switcher Pills (Bottom-right of SVG canvas) */}
        {onSelectScene && (
          <div className="absolute bottom-2 right-2 flex items-center gap-1 bg-[#0b101b]/85 backdrop-blur-sm border border-[#1f293d] rounded-lg p-1">
            {sceneKeys.map((key) => {
              const active = key === scene;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onSelectScene(key)}
                  data-guide={
                    language === 'vi'
                      ? `Chuyển bối cảnh sân khấu Kokoro sang ${SCENE_META[key].vi}.`
                      : `Switch Kokoro live stage backdrop to ${SCENE_META[key].en}.`
                  }
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono transition-colors cursor-pointer ${
                    active
                      ? 'bg-emerald-500 text-zinc-950 font-bold'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-[#1a2235]'
                  }`}
                >
                  {SCENE_META[key].code.split('-')[0]}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Balanced 2-Line Karaoke Subtitle Bar */}
      <div
        className="shrink-0 bg-[#0b101a] border-t border-[#1f293d] px-3 py-2.5 min-h-[60px] flex flex-col justify-center items-center text-center"
        aria-live="polite"
      >
        <p className="text-xs sm:text-sm leading-snug tracking-wide flex flex-wrap justify-center gap-x-1.5">
          {line1Words.map((word, idx) => {
            const isActive = idx === activeWordIndex;
            const isSpoken = activeWordIndex > idx;
            return (
              <span
                key={`l1-${idx}`}
                className={
                  isActive
                    ? 'text-amber-300 bg-amber-400/20 px-1 rounded font-semibold transition-colors'
                    : isSpoken
                      ? 'text-zinc-100 transition-colors'
                      : 'text-zinc-300 transition-colors'
                }
              >
                {word}
              </span>
            );
          })}
        </p>
        {line2 && (
          <p className="text-xs sm:text-sm leading-snug tracking-wide flex flex-wrap justify-center gap-x-1.5 mt-0.5">
            {line2Words.map((word, idx) => {
              const globalIdx = line1Words.length + idx;
              const isActive = globalIdx === activeWordIndex;
              const isSpoken = activeWordIndex > globalIdx;
              return (
                <span
                  key={`l2-${idx}`}
                  className={
                    isActive
                      ? 'text-amber-300 bg-amber-400/20 px-1 rounded font-semibold transition-colors'
                      : isSpoken
                        ? 'text-zinc-100 transition-colors'
                        : 'text-zinc-300 transition-colors'
                  }
                >
                  {word}
                </span>
              );
            })}
          </p>
        )}
      </div>
    </div>
  );
};
