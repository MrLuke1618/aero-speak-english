import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Plane,
  Key,
  Maximize2,
  Minimize2,
  Volume2,
  Square,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Mic,
  Send,
  BarChart3,
  Sparkles,
  BookOpen,
  Award,
  Radio,
  Compass,
} from 'lucide-react';
import {
  KokoroStage,
  KokoroMood,
  KokoroGender,
  AviationScene,
  inferAviationScene,
  speakBalancedText,
} from './components/KokoroStage';
import { EvaluationModal } from './components/EvaluationModal';
import { MockTestModal } from './components/MockTestModal';
import { GuideModal } from './components/GuideModal';
import { ApiKeyModal } from './components/ApiKeyModal';
import {
  AppLanguage,
  ChatMessage,
  DynamicTopic,
  EvaluationReport,
  MainMode,
  SubMode,
  UserSettings,
} from './types';
import { createSpeechRecognizer } from './utils/audio';
import { cleanAiArtifacts } from './utils/textFormatter';
import { translations } from './translations';
import { getInstantCuratedTopic } from './curatedTopics';

type RightPanelTab = 'scenario' | 'coach';

const SUBMODES_BY_MODE: Record<'mode1_daily' | 'mode2_pro', SubMode[]> = {
  mode1_daily: ['coffee_chat', 'travel_survival', 'opinion_builder'],
  mode2_pro: [
    'ielts_part1',
    'ielts_part2',
    'ielts_part3',
    'job_interview',
    'business_pitch',
  ],
};

const SPEED_OPTIONS = [0.85, 1.0, 1.15, 1.3];

export default function App() {
  const [currentMode, setCurrentMode] = useState<MainMode>('mode1_daily');
  const [currentSubMode, setCurrentSubMode] = useState<SubMode>('travel_survival');

  const [settings, setSettings] = useState<UserSettings>(() => {
    const savedCustomKey = localStorage.getItem('aerospeak_custom_key') || undefined;
    const saved = localStorage.getItem('aerospeak_settings');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        return {
          language: parsed.language || 'en',
          targetBand: parsed.targetBand || '7.0',
          autoPlayAudio: parsed.autoPlayAudio ?? true,
          voice: parsed.voice || 'Kore',
          speechRate: parsed.speechRate || 1.0,
          model:
            parsed.model ||
            (savedCustomKey ? 'gemini-3.1-pro-preview' : 'gemini-flash-latest'),
          customApiKey: savedCustomKey,
          isProUnlocked: Boolean(savedCustomKey),
        };
      } catch {
        // Ignore malformed localStorage
      }
    }
    return {
      language: 'en',
      targetBand: '7.0',
      autoPlayAudio: true,
      voice: 'Kore',
      speechRate: 1.0,
      model: savedCustomKey ? 'gemini-3.1-pro-preview' : 'gemini-flash-latest',
      customApiKey: savedCustomKey,
      isProUnlocked: Boolean(savedCustomKey),
    };
  });

  const t = translations[settings.language];
  const isVi = settings.language === 'vi';

  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'greeting_msg',
      role: 'assistant',
      content: translations[settings.language].chat.initialGreeting,
      timestamp: Date.now(),
    },
  ]);

  const [topic, setTopic] = useState<DynamicTopic>(() =>
    getInstantCuratedTopic('mode1_daily', 'travel_survival', settings.language)
  );
  const [questionIdx, setQuestionIdx] = useState<number>(0);
  const [rightTab, setRightTab] = useState<RightPanelTab>('scenario');
  const [coachTurnIdx, setCoachTurnIdx] = useState<number>(0);

  const [isLoadingTopic, setIsLoadingTopic] = useState<boolean>(false);
  const [isLoadingChat, setIsLoadingChat] = useState<boolean>(false);

  // Kokoro Stage State
  const [sceneOverride, setSceneOverride] = useState<AviationScene | null>(null);
  const [kokoroGender, setKokoroGender] = useState<KokoroGender>('female');
  const [kokoroMood, setKokoroMood] = useState<KokoroMood>('idle');
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);
  const [activeWordIndex, setActiveWordIndex] = useState<number>(-1);
  const [subtitleText, setSubtitleText] = useState<string>('');
  const stopSpeechRef = useRef<(() => void) | null>(null);

  // Voice & Text Input State
  const [inputText, setInputText] = useState<string>('');
  const [interimTranscript, setInterimTranscript] = useState<string>('');
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordingSeconds, setRecordingSeconds] = useState<number>(0);
  const [micError, setMicError] = useState<string | null>(null);
  const recordedBlobRef = useRef<Blob | null>(null);
  const recognitionRef = useRef<any>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerIntervalRef = useRef<number | null>(null);

  // Modals & Fullscreen
  const [activeEvaluation, setActiveEvaluation] = useState<EvaluationReport | null>(null);
  const [evaluatedSpeechText, setEvaluatedSpeechText] = useState<string>('');
  const [showMockTestModal, setShowMockTestModal] = useState<boolean>(false);
  const [showGuideModal, setShowGuideModal] = useState<boolean>(false);
  const [showApiKeyModal, setShowApiKeyModal] = useState<boolean>(false);
  const [guideModalTab, setGuideModalTab] = useState<
    'features' | 'rubric' | 'plan' | 'anxiety' | 'apiKey'
  >('features');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  // Below-Menu On-Hover Guide Zone
  const defaultGuideText = isVi
    ? 'Di chuột hoặc chọn bất kỳ nút, thẻ hoặc điều khiển nào để xem hướng dẫn chi tiết trước khi nhấn.'
    : 'Hover or focus any button, tab, or control to see what it will do before activating.';
  const [guideText, setGuideText] = useState<string>(defaultGuideText);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setGuideText(defaultGuideText);
  }, [defaultGuideText]);

  // Delegated On-Hover Guide Zone handler
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const handleEnter = (event: Event) => {
      const target = event.target as HTMLElement | null;
      const el = target?.closest('[data-guide]');
      if (el) {
        const msg = el.getAttribute('data-guide');
        if (msg) setGuideText(msg);
      }
    };

    const handleLeave = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-guide]')) {
        setGuideText(defaultGuideText);
      }
    };

    root.addEventListener('pointerover', handleEnter);
    root.addEventListener('focusin', handleEnter);
    root.addEventListener('pointerout', handleLeave);
    root.addEventListener('focusout', handleLeave);

    return () => {
      root.removeEventListener('pointerover', handleEnter);
      root.removeEventListener('focusin', handleEnter);
      root.removeEventListener('pointerout', handleLeave);
      root.removeEventListener('focusout', handleLeave);
    };
  }, [defaultGuideText]);

  // Single [F10] Portfolio Exit Listener (no duplicate Exit button)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F10') {
        e.preventDefault();
        window.parent.postMessage({ type: 'PORTFOLIO_EXIT_GAME' }, '*');
      }
    };
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    window.addEventListener('keydown', handleKeyDown);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, []);

  // Cleanup timers & speech on unmount
  useEffect(() => {
    return () => {
      stopSpeechRef.current?.();
      if (timerIntervalRef.current) window.clearInterval(timerIntervalRef.current);
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // Ignore
        }
      }
    };
  }, []);

  const activeScene: AviationScene =
    sceneOverride ?? inferAviationScene(currentSubMode, topic?.title);

  const activeQuestion =
    topic?.questions?.[questionIdx] ||
    topic?.cueCard?.topic ||
    topic?.context ||
    '';

  const latestAssistantMsg =
    [...messages].reverse().find((m) => m.role === 'assistant')?.content ||
    activeQuestion;

  // Keep subtitle synced when idle
  useEffect(() => {
    if (!isSpeaking) {
      setSubtitleText(
        rightTab === 'coach' && messages.length > 1
          ? latestAssistantMsg
          : activeQuestion || topic.title
      );
    }
  }, [isSpeaking, rightTab, messages.length, latestAssistantMsg, activeQuestion, topic.title]);

  // Sync Kokoro mood with loading state
  useEffect(() => {
    if (isLoadingChat || isLoadingTopic) {
      setKokoroMood('loading');
    } else if (isSpeaking) {
      setKokoroMood('speaking');
    } else {
      setKokoroMood((prev) => (prev === 'loading' || prev === 'speaking' ? 'idle' : prev));
    }
  }, [isLoadingChat, isLoadingTopic, isSpeaking]);

  const handleUpdateSettings = (newPartial: Partial<UserSettings>) => {
    setSettings((prev) => {
      const updated = { ...prev, ...newPartial };
      localStorage.setItem('aerospeak_settings', JSON.stringify(updated));
      return updated;
    });
  };

  const handleSaveApiKey = (key: string) => {
    localStorage.setItem('aerospeak_custom_key', key);
    handleUpdateSettings({
      customApiKey: key,
      isProUnlocked: true,
      model: 'gemini-3.1-pro-preview',
    });
  };

  const handleRemoveApiKey = () => {
    localStorage.removeItem('aerospeak_custom_key');
    handleUpdateSettings({
      customApiKey: undefined,
      isProUnlocked: false,
      model: 'gemini-flash-latest',
    });
  };

  const handleToggleLanguage = (newLang: AppLanguage) => {
    if (settings.language === newLang) return;
    handleUpdateSettings({ language: newLang });
    setMessages((prev) => {
      if (prev.length <= 1) {
        return [
          {
            id: 'greeting_msg',
            role: 'assistant',
            content: translations[newLang].chat.initialGreeting,
            timestamp: Date.now(),
          },
        ];
      }
      return prev;
    });
    fetchTopic(currentMode, currentSubMode, newLang);
  };

  const getApiHeaders = () => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (settings.customApiKey) {
      headers['x-gemini-api-key'] = settings.customApiKey;
    }
    return headers;
  };

  const triggerSpeak = useCallback(
    async (textToSpeak: string) => {
      stopSpeechRef.current?.();
      const clean = cleanAiArtifacts(textToSpeak);
      if (!clean) return;
      setSubtitleText(clean);

      const cancelFn = await speakBalancedText(clean, settings.language, {
        voice: settings.voice,
        rate: settings.speechRate,
        onStart: () => {
          setIsSpeaking(true);
          setKokoroMood('speaking');
        },
        onWordChange: (idx) => {
          setActiveWordIndex(idx);
        },
        onEnd: () => {
          setIsSpeaking(false);
          setActiveWordIndex(-1);
          setKokoroMood('idle');
        },
      });
      stopSpeechRef.current = cancelFn;
    },
    [settings.language, settings.voice, settings.speechRate]
  );

  const handleStopSpeak = () => {
    stopSpeechRef.current?.();
    stopSpeechRef.current = null;
    setIsSpeaking(false);
    setActiveWordIndex(-1);
    setKokoroMood('idle');
  };

  const fetchTopic = async (
    mode: MainMode,
    subMode: SubMode,
    lang = settings.language
  ) => {
    setIsLoadingTopic(true);
    setQuestionIdx(0);
    setSceneOverride(null);
    try {
      const res = await fetch('/api/generate-topic', {
        method: 'POST',
        headers: getApiHeaders(),
        body: JSON.stringify({ mode, subMode, language: lang, model: settings.model }),
      });
      if (res.ok) {
        const data = await res.json();
        setTopic(data);
      } else {
        setTopic(getInstantCuratedTopic(mode, subMode, lang));
      }
    } catch {
      setTopic(getInstantCuratedTopic(mode, subMode, lang));
    } finally {
      setIsLoadingTopic(false);
    }
  };

  useEffect(() => {
    if (currentMode !== 'mode4_guide' && currentMode !== 'mode3_mock') {
      fetchTopic(currentMode, currentSubMode, settings.language);
    }
  }, [currentMode, currentSubMode]);

  const handleSelectMode = (mode: MainMode) => {
    setCurrentMode(mode);
    if (mode === 'mode1_daily') {
      setCurrentSubMode('travel_survival');
      setRightTab('scenario');
    } else if (mode === 'mode2_pro') {
      setCurrentSubMode('ielts_part1');
      setRightTab('scenario');
    } else if (mode === 'mode3_mock') {
      setShowMockTestModal(true);
    } else if (mode === 'mode4_guide') {
      setShowGuideModal(true);
    }
  };

  const handleSendMessage = async (text: string, userAudioBlob?: Blob) => {
    const trimmed = text.trim();
    if (!trimmed || isLoadingChat) return;

    const userAudioUrl = userAudioBlob ? URL.createObjectURL(userAudioBlob) : undefined;
    const userMessage: ChatMessage = {
      id: `usr_${Date.now()}`,
      role: 'user',
      content: trimmed,
      timestamp: Date.now(),
      userAudioUrl,
      modeAtTime: currentMode,
      subModeAtTime: currentSubMode,
    };

    const newMessages = [...messages, userMessage];
    setMessages(newMessages);
    setCoachTurnIdx(newMessages.length - 1);
    setRightTab('coach');
    setIsLoadingChat(true);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: getApiHeaders(),
        body: JSON.stringify({
          mode: currentMode,
          subMode: currentSubMode,
          messages: newMessages.map((m) => ({ role: m.role, content: m.content })),
          language: settings.language,
          targetBand: settings.targetBand,
          model: settings.model,
          activeTopic: topic ? `${topic.title}: ${topic.context}` : '',
        }),
      });

      if (!res.ok) {
        throw new Error('Chat response failed');
      }

      const data = await res.json();
      const rawReply =
        data.reply ||
        (isVi
          ? 'Tôi chưa nghe rõ. Bạn có thể diễn đạt lại không?'
          : "I didn't catch that. Could you try rephrasing?");
      const replyText = cleanAiArtifacts(rawReply);

      const assistantMessage: ChatMessage = {
        id: `ast_${Date.now()}`,
        role: 'assistant',
        content: replyText,
        timestamp: Date.now(),
        modeAtTime: currentMode,
        subModeAtTime: currentSubMode,
      };

      setMessages((prev) => {
        const updated = [...prev, assistantMessage];
        setCoachTurnIdx(updated.length - 1);
        return updated;
      });
      setKokoroMood('correct');

      if (settings.autoPlayAudio) {
        triggerSpeak(replyText);
      }
    } catch {
      const errorMessage: ChatMessage = {
        id: `err_${Date.now()}`,
        role: 'assistant',
        content: t.chat.connectionError,
        timestamp: Date.now(),
      };
      setMessages((prev) => {
        const updated = [...prev, errorMessage];
        setCoachTurnIdx(updated.length - 1);
        return updated;
      });
      setKokoroMood('wrong');
    } finally {
      setIsLoadingChat(false);
    }
  };

  const handleEvaluateSpeech = async (speechText: string) => {
    const trimmed = speechText.trim();
    if (!trimmed || isLoadingChat) return;
    setIsLoadingChat(true);
    setEvaluatedSpeechText(trimmed);

    try {
      const res = await fetch('/api/evaluate', {
        method: 'POST',
        headers: getApiHeaders(),
        body: JSON.stringify({
          speechText: trimmed,
          topic: topic?.title || 'Speaking Turn',
          mode: currentMode,
          targetBand: settings.targetBand,
          language: settings.language,
          model: settings.model,
        }),
      });

      if (!res.ok) {
        throw new Error('Evaluation request failed');
      }

      const report: EvaluationReport = await res.json();
      setActiveEvaluation(report);
      const numericBand = parseFloat(report.estimatedBand);
      setKokoroMood(!Number.isNaN(numericBand) && numericBand < 5.0 ? 'wrong' : 'correct');
    } catch {
      setKokoroMood('wrong');
      const errNotice: ChatMessage = {
        id: `eval_err_${Date.now()}`,
        role: 'assistant',
        content: isVi
          ? 'Không thể kết nối máy chủ chấm điểm lúc này. Hãy kiểm tra Gemini API Key hoặc thử lại.'
          : 'Unable to reach evaluation server right now. Check your Gemini API Key or try again.',
        timestamp: Date.now(),
      };
      setMessages((prev) => {
        const updated = [...prev, errNotice];
        setCoachTurnIdx(updated.length - 1);
        return updated;
      });
      setRightTab('coach');
    } finally {
      setIsLoadingChat(false);
    }
  };

  const handleMockTestFinished = (
    report: EvaluationReport,
    fullTranscript: string
  ) => {
    setShowMockTestModal(false);
    setEvaluatedSpeechText(fullTranscript);
    setActiveEvaluation(report);
    setKokoroMood('correct');

    const summaryMsg: ChatMessage = {
      id: `mock_res_${Date.now()}`,
      role: 'assistant',
      content: `${t.mockTest.testFinishedSummary}\n• ${t.evaluation.estimatedBand}: ${cleanAiArtifacts(report.estimatedBand)}\n• ${t.evaluation.overallComment} "${cleanAiArtifacts(report.overallComment)}"`,
      timestamp: Date.now(),
    };
    setMessages((prev) => {
      const updated = [...prev, summaryMsg];
      setCoachTurnIdx(updated.length - 1);
      return updated;
    });
    setRightTab('coach');
  };

  // Voice Recording Controls
  const startRecording = async () => {
    setMicError(null);
    setInterimTranscript('');
    recordedBlobRef.current = null;
    audioChunksRef.current = [];

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;
      mediaRecorder.ondataavailable = (event) => {
        if (event.data.size > 0) audioChunksRef.current.push(event.data);
      };
      mediaRecorder.onstop = () => {
        recordedBlobRef.current = new Blob(audioChunksRef.current, {
          type: 'audio/webm',
        });
        stream.getTracks().forEach((track) => track.stop());
      };
      mediaRecorder.start();
    } catch {
      setMicError(t.voiceInput.micPermissionError);
    }

    const recognizer = createSpeechRecognizer(
      (text: string, isFinal: boolean) => {
        if (isFinal) {
          setInputText((prev) => (prev ? `${prev.trim()} ${text.trim()}` : text.trim()));
          setInterimTranscript('');
        } else {
          setInterimTranscript(text);
        }
      },
      (err: string) => {
        if (err === 'not-allowed') setMicError(t.voiceInput.micPermissionError);
      },
      () => {}
    );

    if (recognizer) {
      recognitionRef.current = recognizer;
      try {
        recognizer.start();
      } catch {
        // Ignore
      }
    } else {
      setMicError(t.voiceInput.micNotSupported);
    }

    setIsRecording(true);
    setRecordingSeconds(0);
    timerIntervalRef.current = window.setInterval(() => {
      setRecordingSeconds((prev) => prev + 1);
    }, 1000);
  };

  const stopRecording = () => {
    setIsRecording(false);
    setInterimTranscript('');
    if (timerIntervalRef.current) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore
      }
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
  };

  const handleSubmitResponse = () => {
    if (isRecording) stopRecording();
    const combined = `${inputText} ${interimTranscript}`.trim();
    if (!combined || isLoadingChat) return;
    handleSendMessage(combined, recordedBlobRef.current || undefined);
    setInputText('');
    setInterimTranscript('');
  };

  const handleToggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  const totalQuestions = topic?.questions?.length || 1;
  const activeMessage = messages[coachTurnIdx] || messages[messages.length - 1];

  const starters = [
    t.chat.starters.dailyChat,
    t.chat.starters.ieltsPractice,
    t.chat.starters.jobInterview,
    t.chat.starters.guideHelp,
  ];

  return (
    <div
      ref={rootRef}
      className="h-screen w-screen overflow-hidden flex flex-col bg-[#080a0f] text-zinc-100 font-sans selection:bg-emerald-500/25 selection:text-emerald-300"
    >
      {/* TOP COMPACT HUD BAR */}
      <header className="shrink-0 bg-[#0d121c] border-b border-[#1f293d] px-3 py-2 flex items-center justify-between gap-2">
        {/* Brand Badge */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-8 h-8 rounded-lg bg-emerald-500 text-zinc-950 flex items-center justify-center shadow-lg shadow-emerald-500/20">
            <Plane className="w-4 h-4" />
          </div>
          <div className="leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="font-mono font-bold text-sm text-zinc-100 tracking-tight">
                {t.appName}
              </span>
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border ${
                  settings.isProUnlocked
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                    : 'bg-sky-500/10 text-sky-300 border-sky-500/30'
                }`}
              >
                {settings.isProUnlocked ? 'PRO' : '2027 HUD'}
              </span>
            </div>
            <p className="text-[11px] text-zinc-400 hidden sm:block truncate max-w-[200px]">
              {t.coachTitle}
            </p>
          </div>
        </div>

        {/* Mode Tabs + Sub-Mode Pills */}
        <nav
          className="flex items-center gap-1.5 overflow-hidden"
          aria-label="Training Modes"
        >
          {(
            [
              {
                id: 'mode1_daily',
                label: t.modes.mode1_daily.title,
                icon: Radio,
                guide: isVi
                  ? 'Chuyển sang chế độ Giao tiếp hàng ngày, Du lịch và Sân bay.'
                  : 'Switch to Daily Fluency, Travel Survival, and Airport roleplay scenarios.',
              },
              {
                id: 'mode2_pro',
                label: t.modes.mode2_pro.title,
                icon: Award,
                guide: isVi
                  ? 'Chuyển sang luyện thi IELTS Speaking Part 1-3 và Phỏng vấn chuyên nghiệp.'
                  : 'Switch to IELTS Speaking Part 1-3, Job Interview, and Business Pitch practice.',
              },
              {
                id: 'mode3_mock',
                label: t.modes.mode3_mock.title,
                icon: Sparkles,
                guide: isVi
                  ? 'Mở phòng thi thử IELTS Speaking 3 phần có bấm giờ nghiêm ngặt.'
                  : 'Launch the timed 3-part Strict IELTS Mock Test examination modal.',
              },
              {
                id: 'mode4_guide',
                label: t.modes.mode4_guide.title,
                icon: Compass,
                guide: isVi
                  ? 'Mở cẩm nang tiêu chí chấm điểm, lộ trình 30 ngày và mẹo giảm lo âu.'
                  : 'Open the Examiner Guide, 4-pillar scoring rubric, and 30-day study plan.',
              },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = currentMode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectMode(item.id)}
                data-guide={item.guide}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                  active
                    ? 'bg-emerald-500 text-zinc-950 font-semibold'
                    : 'bg-[#151c2c] text-zinc-300 hover:bg-[#1d273d] border border-[#243049]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="hidden md:inline">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Right Utility Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* EN / VI Toggle */}
          <button
            type="button"
            onClick={() => handleToggleLanguage(isVi ? 'en' : 'vi')}
            data-guide={
              isVi
                ? 'Chuyển đổi toàn bộ giao diện và chủ đề giữa Tiếng Việt và Tiếng Anh.'
                : 'Switch the interface, prompts, and coach feedback between English and Vietnamese.'
            }
            className="px-2.5 py-1.5 rounded-lg bg-[#151c2c] hover:bg-[#1e283e] border border-[#25314b] text-xs font-mono font-bold text-sky-300 transition-colors cursor-pointer"
          >
            {isVi ? 'VI / EN' : 'EN / VI'}
          </button>

          {/* API Key Modal Trigger */}
          <button
            type="button"
            onClick={() => setShowApiKeyModal(true)}
            data-guide={
              isVi
                ? 'Nhập hoặc quản lý Gemini API Key cá nhân để mở khóa mô hình Pro.'
                : 'Open the Gemini API Key settings modal to unlock Pro models with your own key.'
            }
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
              settings.isProUnlocked
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-[#151c2c] hover:bg-[#1e283e] border-[#25314b] text-amber-300'
            }`}
          >
            <Key className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">API Key</span>
          </button>

          {/* Fullscreen Button */}
          <button
            type="button"
            onClick={handleToggleFullscreen}
            data-guide={
              isVi
                ? 'Bật hoặc tắt chế độ toàn màn hình để tập trung luyện nói không bị xao nhãng.'
                : 'Toggle fullscreen mode for a distraction-free 16:9 cockpit speaking view.'
            }
            className="p-1.5 rounded-lg bg-[#151c2c] hover:bg-[#1e283e] border border-[#25314b] text-zinc-300 transition-colors cursor-pointer"
            aria-label="Toggle Fullscreen"
          >
            {isFullscreen ? (
              <Minimize2 className="w-4 h-4" />
            ) : (
              <Maximize2 className="w-4 h-4" />
            )}
          </button>
        </div>
      </header>

      {/* MAIN 40% LEFT / 60% RIGHT STAGE */}
      <main className="flex-1 min-h-0 overflow-hidden grid grid-cols-1 lg:grid-cols-[40fr_60fr] gap-3 p-3">
        {/* LEFT 40%: Kokoro Live Stage + Speak/Speed Dock */}
        <section className="flex flex-col gap-2 min-h-0 overflow-hidden">
          <KokoroStage
            scene={activeScene}
            mood={kokoroMood}
            gender={kokoroGender}
            subtitleText={subtitleText}
            activeWordIndex={activeWordIndex}
            language={settings.language}
            onSelectScene={(s) => setSceneOverride(s)}
            onToggleGender={() =>
              setKokoroGender((prev) => (prev === 'female' ? 'male' : 'female'))
            }
          />

          {/* Compact Speak / Speed Bar Docked Underneath */}
          <div className="shrink-0 bg-[#0d121d] border border-[#1f293d] rounded-xl px-3 py-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {isSpeaking ? (
                <button
                  type="button"
                  onClick={handleStopSpeak}
                  data-guide={
                    isVi
                      ? 'Dừng phát âm thanh và chữ chạy karaoke của Kokoro ngay lập tức.'
                      : 'Stop Kokoro voice playback and reset the karaoke subtitle bar.'
                  }
                  className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>{t.chat.stopAudio}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => triggerSpeak(subtitleText || activeQuestion)}
                  data-guide={
                    isVi
                      ? 'Nghe Kokoro đọc câu hỏi hoặc phản hồi hiện tại kèm chữ chạy karaoke.'
                      : 'Play the active prompt or AI feedback aloud with balanced 2-line karaoke highlighting.'
                  }
                  className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>{isVi ? 'Đọc câu' : 'Speak'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() =>
                  handleUpdateSettings({ autoPlayAudio: !settings.autoPlayAudio })
                }
                data-guide={
                  isVi
                    ? 'Bật hoặc tắt tự động phát giọng nói khi AI trả lời.'
                    : 'Toggle automatic voice playback whenever the AI examiner replies.'
                }
                className={`px-2.5 py-1.5 rounded-lg border text-xs font-mono transition-colors cursor-pointer ${
                  settings.autoPlayAudio
                    ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                    : 'bg-[#141b2b] border-[#243049] text-zinc-400'
                }`}
              >
                AUTO {settings.autoPlayAudio ? 'ON' : 'OFF'}
              </button>
            </div>

            {/* Speed Selector Pills */}
            <div className="flex items-center gap-1">
              <span className="text-[11px] font-mono text-zinc-400 mr-1 hidden sm:inline">
                SPD
              </span>
              {SPEED_OPTIONS.map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => handleUpdateSettings({ speechRate: spd })}
                  data-guide={
                    isVi
                      ? `Đặt tốc độ đọc của Kokoro thành ${spd}x.`
                      : `Set Kokoro speech playback speed to ${spd}x.`
                  }
                  className={`px-2 py-1 rounded text-[11px] font-mono transition-colors cursor-pointer ${
                    settings.speechRate === spd
                      ? 'bg-amber-400 text-zinc-950 font-bold'
                      : 'bg-[#141b2b] text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>
          </div>
        </section>

        {/* RIGHT 60%: Bento Box + Carousel + Voice/Text Input Dock */}
        <section className="flex flex-col gap-2 min-h-0 overflow-hidden">
          {/* Sub-mode Strip + Bento View Switcher */}
          <div className="shrink-0 bg-[#0d121d] border border-[#1f293d] rounded-xl px-3 py-2 flex items-center justify-between gap-2">
            {/* Sub-Mode Selector Pills */}
            <div className="flex items-center gap-1.5 overflow-hidden">
              {(currentMode === 'mode1_daily' || currentMode === 'mode2_pro') &&
                SUBMODES_BY_MODE[currentMode].map((sub) => {
                  const active = currentSubMode === sub;
                  const label =
                    currentMode === 'mode1_daily'
                      ? t.modes.mode1_daily.submodes[
                          sub as keyof typeof t.modes.mode1_daily.submodes
                        ]
                      : t.modes.mode2_pro.submodes[
                          sub as keyof typeof t.modes.mode2_pro.submodes
                        ];
                  return (
                    <button
                      key={sub}
                      type="button"
                      onClick={() => {
                        setCurrentSubMode(sub);
                        setRightTab('scenario');
                      }}
                      data-guide={
                        isVi
                          ? `Chọn chủ đề luyện tập "${label}" và cập nhật bối cảnh Kokoro.`
                          : `Select the "${label}" practice track and update Kokoro's scene.`
                      }
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors cursor-pointer shrink-0 ${
                        active
                          ? 'bg-sky-500 text-zinc-950 font-semibold'
                          : 'bg-[#151c2c] text-zinc-300 hover:bg-[#1e283e]'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
            </div>

            {/* Bento View Switcher: Scenario vs AI Coach */}
            <div className="flex items-center gap-1 bg-[#141b2b] p-0.5 rounded-lg border border-[#243049] shrink-0">
              <button
                type="button"
                onClick={() => setRightTab('scenario')}
                data-guide={
                  isVi
                    ? 'Xem thẻ tình huống, câu hỏi luyện tập và từ vựng gợi ý.'
                    : 'View the active scenario card, paginated practice questions, and key vocabulary.'
                }
                className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                  rightTab === 'scenario'
                    ? 'bg-emerald-500 text-zinc-950 font-semibold'
                    : 'text-zinc-300 hover:text-white'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>{isVi ? 'Tình huống' : 'Scenario'}</span>
              </button>
              <button
                type="button"
                onClick={() => setRightTab('coach')}
                data-guide={
                  isVi
                    ? 'Xem phản hồi từ giám khảo AI, bản dịch và nút chấm điểm chi tiết.'
                    : 'View AI examiner replies, feedback turns, and detailed Band score evaluation.'
                }
                className={`px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                  rightTab === 'coach'
                    ? 'bg-emerald-500 text-zinc-950 font-semibold'
                    : 'text-zinc-300 hover:text-white'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                <span>
                  {isVi ? 'Giám khảo AI' : 'AI Coach'} ({messages.length})
                </span>
              </button>
            </div>
          </div>

          {/* CENTER BENTO CARD (Zero-Scrollbar Paginated Content) */}
          <div className="flex-1 min-h-0 bg-[#0d121d] border border-[#1f293d] rounded-xl p-4 flex flex-col justify-between gap-3 overflow-hidden">
            {rightTab === 'scenario' ? (
              <>
                {/* Top Topic Header */}
                <div className="flex items-start justify-between gap-3 shrink-0">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-mono text-[11px] font-semibold">
                        {isVi ? 'BỐI CẢNH HIỆN TẠI' : 'ACTIVE SCENARIO'}
                      </span>
                      <span className="text-xs font-mono text-zinc-400">
                        {t.targetGoal} {settings.targetBand}
                      </span>
                    </div>
                    <h2 className="text-base sm:text-lg font-bold text-zinc-100 truncate">
                      {isLoadingTopic ? t.topicCard.loading : topic.title}
                    </h2>
                    <p className="text-xs sm:text-sm text-zinc-400 line-clamp-2 mt-0.5">
                      {topic.context}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => fetchTopic(currentMode, currentSubMode, settings.language)}
                    disabled={isLoadingTopic}
                    data-guide={
                      isVi
                        ? 'Tạo hoặc đổi sang một chủ đề tình huống mới trong mục này.'
                        : 'Generate or cycle to a fresh speaking scenario for the current mode.'
                    }
                    className="px-2.5 py-1.5 rounded-lg bg-[#151c2c] hover:bg-[#1e283e] border border-[#25314b] text-xs font-medium text-zinc-200 flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${isLoadingTopic ? 'animate-spin' : ''}`}
                    />
                    <span>{t.topicCard.changeTopic}</span>
                  </button>
                </div>

                {/* Single-Prompt Carousel Box (< Prev | 1 / N | Next >) */}
                <div className="flex-1 min-h-0 bg-[#111827] border border-[#222e46] rounded-xl p-4 flex flex-col justify-between gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono uppercase tracking-wider text-sky-300">
                      {topic.cueCard
                        ? t.topicCard.cueCardTopic
                        : isVi
                          ? 'Câu hỏi luyện tập'
                          : 'Practice Prompt'}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setQuestionIdx((prev) =>
                            prev > 0 ? prev - 1 : totalQuestions - 1
                          )
                        }
                        data-guide={
                          isVi
                            ? 'Chuyển về câu hỏi trước đó trong tình huống này.'
                            : 'Go to the previous question in this scenario.'
                        }
                        className="p-1 rounded bg-[#1a2336] hover:bg-[#233049] text-zinc-200 transition-colors cursor-pointer"
                        aria-label="Previous question"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="text-xs font-mono text-zinc-300 px-1.5">
                        {questionIdx + 1} / {totalQuestions}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setQuestionIdx((prev) => (prev + 1) % totalQuestions)
                        }
                        data-guide={
                          isVi
                            ? 'Chuyển sang câu hỏi tiếp theo trong tình huống này.'
                            : 'Advance to the next question in this scenario.'
                        }
                        className="p-1 rounded bg-[#1a2336] hover:bg-[#233049] text-zinc-200 transition-colors cursor-pointer"
                        aria-label="Next question"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <p className="text-sm sm:text-base font-medium text-zinc-100 leading-relaxed line-clamp-3">
                    {activeQuestion}
                  </p>

                  <div className="flex items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => triggerSpeak(activeQuestion)}
                        data-guide={
                          isVi
                            ? 'Nghe Kokoro đọc to câu hỏi này để luyện nghe và phản xạ.'
                            : 'Have Kokoro read this prompt aloud with karaoke highlighting.'
                        }
                        className="px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 text-sky-300 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>{isVi ? 'Nghe câu hỏi' : 'Hear Prompt'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSendMessage(activeQuestion)}
                        data-guide={
                          isVi
                            ? 'Gửi câu hỏi này cho Giám khảo AI để bắt đầu hội thoại mẫu.'
                            : 'Send this prompt to the AI Coach to start a guided conversation.'
                        }
                        className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>{isVi ? 'Hỏi AI câu này' : 'Practice with AI'}</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Suggested Key Words Strip */}
                <div className="shrink-0 flex items-center gap-1.5 flex-wrap">
                  <span className="text-[11px] font-mono text-zinc-400 mr-1">
                    {isVi ? 'TỪ KHÓA:' : 'KEY VOCAB:'}
                  </span>
                  {(topic.suggestedKeyWords || []).slice(0, 4).map((kw) => (
                    <button
                      key={kw}
                      type="button"
                      onClick={() =>
                        setInputText((prev) =>
                          prev ? `${prev.trim()} ${kw.split('(')[0].trim()}` : kw.split('(')[0].trim()
                        )
                      }
                      data-guide={
                        isVi
                          ? `Chèn cụm từ "${kw}" vào ô trả lời của bạn.`
                          : `Insert the recommended phrase "${kw}" into your draft response.`
                      }
                      className="px-2 py-0.5 rounded bg-[#141b2b] hover:bg-[#1e2940] border border-[#25324c] text-xs text-amber-300/90 transition-colors cursor-pointer truncate max-w-[190px]"
                    >
                      {kw}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              /* AI COACH & FEEDBACK BENTO VIEW */
              <>
                <div className="flex items-center justify-between gap-2 shrink-0">
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded font-mono text-[11px] font-semibold border ${
                        activeMessage?.role === 'user'
                          ? 'bg-sky-500/15 border-sky-500/35 text-sky-300'
                          : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                      }`}
                    >
                      {activeMessage?.role === 'user'
                        ? isVi
                          ? 'BẠN ĐÃ NÓI'
                          : 'YOUR TURN'
                        : isVi
                          ? 'GIÁM KHẢO AI'
                          : 'AI EXAMINER'}
                    </span>
                    {activeEvaluation && (
                      <button
                        type="button"
                        onClick={() => setActiveEvaluation(activeEvaluation)}
                        data-guide={
                          isVi
                            ? 'Mở lại bảng báo cáo chấm điểm Band IELTS chi tiết.'
                            : 'Open the full IELTS Band evaluation report modal.'
                        }
                        className="px-2 py-0.5 rounded bg-amber-400/15 border border-amber-400/40 text-amber-300 text-xs font-mono font-bold cursor-pointer"
                      >
                        BAND {cleanAiArtifacts(activeEvaluation.estimatedBand)}
                      </button>
                    )}
                  </div>

                  {/* Turn Carousel Controls */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setCoachTurnIdx((prev) =>
                          prev > 0 ? prev - 1 : messages.length - 1
                        )
                      }
                      data-guide={
                        isVi
                          ? 'Xem lượt hội thoại trước đó.'
                          : 'View the previous conversation turn.'
                      }
                      className="p-1 rounded bg-[#1a2336] hover:bg-[#233049] text-zinc-200 transition-colors cursor-pointer"
                      aria-label="Previous turn"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="text-xs font-mono text-zinc-300 px-1.5">
                      {Math.min(coachTurnIdx + 1, messages.length)} / {messages.length}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setCoachTurnIdx((prev) => (prev + 1) % messages.length)
                      }
                      data-guide={
                        isVi
                          ? 'Xem lượt hội thoại tiếp theo.'
                          : 'View the next conversation turn.'
                      }
                      className="p-1 rounded bg-[#1a2336] hover:bg-[#233049] text-zinc-200 transition-colors cursor-pointer"
                      aria-label="Next turn"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Message Body (Compact, Zero-Scroll) */}
                <div className="flex-1 min-h-0 bg-[#111827] border border-[#222e46] rounded-xl p-4 flex flex-col justify-between gap-2 overflow-hidden">
                  <p className="text-sm sm:text-base text-zinc-100 leading-relaxed line-clamp-5 whitespace-pre-line">
                    {isLoadingChat
                      ? t.chat.thinking
                      : cleanAiArtifacts(activeMessage?.content || '')}
                  </p>

                  <div className="flex items-center justify-between gap-2 pt-1 shrink-0">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          triggerSpeak(activeMessage?.content || activeQuestion)
                        }
                        data-guide={
                          isVi
                            ? 'Nghe Kokoro đọc lượt phản hồi này với phụ đề karaoke.'
                            : 'Listen to this message spoken aloud by Kokoro with karaoke captions.'
                        }
                        className="px-2.5 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 text-sky-300 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                        <span>{t.chat.listenPronunciation}</span>
                      </button>

                      {activeMessage?.role === 'user' && (
                        <button
                          type="button"
                          onClick={() =>
                            handleEvaluateSpeech(activeMessage.content)
                          }
                          data-guide={
                            isVi
                              ? 'Chấm điểm IELTS 4 tiêu chí cho câu trả lời này.'
                              : 'Run a full 4-pillar IELTS/CEFR evaluation on this spoken turn.'
                          }
                          className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <BarChart3 className="w-3.5 h-3.5" />
                          <span>{t.chat.evalTurnBtn}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Quick Starter Strip (2x2 or 1-row pills when starting) */}
                <div className="shrink-0 grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {starters.map((st) => (
                    <button
                      key={st.title}
                      type="button"
                      onClick={() => handleSendMessage(st.prompt)}
                      data-guide={st.desc}
                      className="px-2 py-1.5 rounded-lg bg-[#141b2b] hover:bg-[#1d273e] border border-[#25324c] text-left transition-colors cursor-pointer truncate"
                    >
                      <span className="text-xs font-medium text-zinc-200 block truncate">
                        {st.title}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          {/* VOICE & TEXT RESPONSE DOCK */}
          <div className="shrink-0 bg-[#0d121d] border border-[#1f293d] rounded-xl px-3 py-2 flex flex-col gap-1.5">
            {(interimTranscript || micError) && (
              <div className="text-xs font-mono px-1 truncate">
                {micError ? (
                  <span className="text-rose-400">{micError}</span>
                ) : (
                  <span className="text-amber-300">
                    {t.voiceInput.listeningInterim} {interimTranscript}
                  </span>
                )}
              </div>
            )}

            <div className="flex items-center gap-2">
              {/* Mic Record Toggle */}
              <button
                type="button"
                onClick={isRecording ? stopRecording : startRecording}
                disabled={isLoadingChat}
                data-guide={
                  isRecording
                    ? isVi
                      ? 'Dừng ghi âm giọng nói của bạn.'
                      : 'Stop recording your voice and finalize the transcript.'
                    : isVi
                      ? 'Bật micro để nói tiếng Anh trực tiếp và chuyển thành văn bản.'
                      : 'Start microphone recording with live English speech-to-text.'
                }
                className={`px-3 py-2 rounded-lg font-medium text-xs flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
                  isRecording
                    ? 'bg-rose-500 text-white animate-pulse'
                    : 'bg-[#151c2c] hover:bg-[#1e283e] border border-[#25314b] text-emerald-300'
                }`}
              >
                {isRecording ? (
                  <>
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span className="font-mono">{recordingSeconds}s</span>
                  </>
                ) : (
                  <>
                    <Mic className="w-4 h-4" />
                    <span className="hidden sm:inline">
                      {isVi ? 'Nói' : 'Mic'}
                    </span>
                  </>
                )}
              </button>

              {/* Text Input */}
              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSubmitResponse();
                  }
                }}
                placeholder={
                  isRecording
                    ? t.voiceInput.placeholderActive
                    : t.voiceInput.placeholderIdle
                }
                disabled={isLoadingChat}
                data-guide={
                  isVi
                    ? 'Nhập câu trả lời tiếng Anh của bạn hoặc dùng micro, sau đó nhấn Enter để gửi.'
                    : 'Type or dictate your English response here, then press Enter or Send.'
                }
                className="flex-1 min-w-0 bg-[#111827] border border-[#222e46] focus:border-emerald-500/60 rounded-lg px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 outline-none"
              />

              {/* Evaluate Now Button */}
              <button
                type="button"
                onClick={() =>
                  handleEvaluateSpeech(`${inputText} ${interimTranscript}`.trim())
                }
                disabled={
                  isLoadingChat || !`${inputText} ${interimTranscript}`.trim()
                }
                data-guide={
                  isVi
                    ? 'Chấm điểm ngay câu trả lời hiện tại theo chuẩn IELTS 4 tiêu chí.'
                    : 'Evaluate your current draft immediately for Band score, grammar, and vocabulary.'
                }
                className="px-3 py-2 rounded-lg bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/40 text-amber-300 text-xs font-semibold shrink-0 transition-colors cursor-pointer disabled:opacity-40"
              >
                {t.voiceInput.evaluateNow}
              </button>

              {/* Send Button */}
              <button
                type="button"
                onClick={handleSubmitResponse}
                disabled={
                  isLoadingChat || !`${inputText} ${interimTranscript}`.trim()
                }
                data-guide={
                  isVi
                    ? 'Gửi câu trả lời cho Giám khảo AI để nhận phản hồi hội thoại.'
                    : 'Send your response to the AI Examiner and continue the dialogue.'
                }
                className="px-3 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-bold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer disabled:opacity-40"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{t.voiceInput.send}</span>
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* DEDICATED BELOW-MENU ON-HOVER GUIDE ZONE + STUDIO WATERMARK */}
      <footer className="shrink-0 bg-[#0b101b] border-t border-[#1f293d] px-4 py-2 min-h-[48px] flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 font-mono text-xs font-bold shrink-0">
            GUIDE
          </span>
          <p className="text-sm sm:text-base text-zinc-200 truncate">
            {guideText}
          </p>
        </div>

        <div className="text-xs font-mono text-zinc-400 shrink-0 hidden sm:block">
          @2026 Developed by MrLuke1618.
        </div>
      </footer>

      {/* MODALS (Preserved) */}
      {activeEvaluation && (
        <EvaluationModal
          evaluation={activeEvaluation}
          userSpeech={evaluatedSpeechText}
          topic={topic?.title}
          onClose={() => setActiveEvaluation(null)}
          voiceName={settings.voice}
          language={settings.language}
        />
      )}

      {showMockTestModal && (
        <MockTestModal
          onClose={() => setShowMockTestModal(false)}
          onFinishEvaluation={handleMockTestFinished}
          voiceName={settings.voice}
          language={settings.language}
          model={settings.model}
        />
      )}

      {showGuideModal && (
        <GuideModal
          onClose={() => setShowGuideModal(false)}
          onAskMentor={(q) => {
            setShowGuideModal(false);
            handleSendMessage(q);
          }}
          language={settings.language}
          initialTab={guideModalTab}
        />
      )}

      {showApiKeyModal && (
        <ApiKeyModal
          currentApiKey={settings.customApiKey}
          onSaveKey={handleSaveApiKey}
          onRemoveKey={handleRemoveApiKey}
          onClose={() => setShowApiKeyModal(false)}
          language={settings.language}
        />
      )}
    </div>
  );
}
