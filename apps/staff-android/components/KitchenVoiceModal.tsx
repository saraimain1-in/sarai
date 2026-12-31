import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  AudioModule,
  RecordingPresets,
  createAudioPlayer,
  useAudioRecorder,
  useAudioRecorderState,
  type AudioPlayer,
} from "expo-audio";
import * as FileSystem from "expo-file-system";
import * as Speech from "expo-speech";
import {
  Check,
  Clock,
  Flame,
  Keyboard,
  Mic,
  Send,
  Square,
  Volume2,
  VolumeX,
  X,
} from "lucide-react-native";
import {
  SARAI_RADIUS,
  type KitchenMenuBoardPayload,
  type KitchenVoiceAction,
} from "@sarai/shared";
import {
  KITCHEN_VOICE_EXAMPLES,
  applyVoiceActions,
  invokeKitchenVoiceParse,
  normalizeRecordedMimeType,
  type KitchenVoiceTurn,
  type SupportedVoiceMimeType,
} from "../lib/kitchen-voice";
import { useI18n } from "../lib/i18n";

interface KitchenVoiceModalProps {
  visible: boolean;
  hotelId: string;
  board: KitchenMenuBoardPayload;
  onClose: () => void;
  onApplied: (summary: string) => void;
}

type VoiceModeState = "idle" | "listening" | "thinking" | "speaking" | "applying";

const RECORDING_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  isMeteringEnabled: true,
};

const VAD_SPEECH_DB = -38;
const VAD_SILENCE_DB = -44;
const VAD_SILENCE_MS = 1600;
const VAD_MIN_CLIP_MS = 1200;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function readRecordedAudioAsBase64(
  uri: string,
): Promise<{ base64: string; mimeType: SupportedVoiceMimeType }> {
  if (Platform.OS === "web" || uri.startsWith("blob:")) {
    try {
      const response = await fetch(uri);
      const blob = await response.blob();
      const buffer = await blob.arrayBuffer();
      return {
        base64: bytesToBase64(new Uint8Array(buffer)),
        mimeType: normalizeRecordedMimeType(blob.type, "web"),
      };
    } finally {
      if (
        uri.startsWith("blob:") &&
        typeof URL !== "undefined" &&
        typeof URL.revokeObjectURL === "function"
      ) {
        URL.revokeObjectURL(uri);
      }
    }
  }
  const file = new FileSystem.File(uri);
  const base64 = await file.base64();
  return { base64, mimeType: normalizeRecordedMimeType("audio/m4a", Platform.OS) };
}

function getOrbPalette(mode: VoiceModeState) {
  switch (mode) {
    case "listening":
      return {
        core: "#E0F2FE",
        mid: "#38BDF8",
        outer: "rgba(56, 189, 248, 0.22)",
        halo: "rgba(56, 189, 248, 0.10)",
        label: "LISTENING...",
        hint: "Speak naturally · tap orb to send",
      };
    case "thinking":
      return {
        core: "#F4F4F5",
        mid: "#A1A1AA",
        outer: "rgba(255, 255, 255, 0.16)",
        halo: "rgba(255, 255, 255, 0.06)",
        label: "THINKING...",
        hint: "Understanding your kitchen update",
      };
    case "speaking":
      return {
        core: "#FEF3C7",
        mid: "#F59E0B",
        outer: "rgba(245, 158, 11, 0.26)",
        halo: "rgba(245, 158, 11, 0.11)",
        label: "SARAI SPEAKING",
        hint: "Tap orb to interrupt & reply",
      };
    case "applying":
      return {
        core: "#DCFCE7",
        mid: "#22C55E",
        outer: "rgba(34, 197, 94, 0.26)",
        halo: "rgba(34, 197, 94, 0.11)",
        label: "UPDATING MENU...",
        hint: "Saving changes live",
      };
    default:
      return {
        core: "#FFFFFF",
        mid: "#D4D4D8",
        outer: "rgba(255, 255, 255, 0.13)",
        halo: "rgba(255, 255, 255, 0.05)",
        label: "TAP ORB TO SPEAK",
        hint: "Hindi · Hinglish · Regional · English",
      };
  }
}

export function KitchenVoiceModal({
  visible,
  hotelId,
  board,
  onClose,
  onApplied,
}: KitchenVoiceModalProps) {
  const { fonts } = useI18n();
  const recorder = useAudioRecorder(RECORDING_OPTIONS);
  const recorderState = useAudioRecorderState(recorder, 200);

  const [mode, setMode] = useState<VoiceModeState>("idle");
  const [muted, setMuted] = useState(false);
  const [showKeyboard, setShowKeyboard] = useState(false);
  const [textDraft, setTextDraft] = useState("");
  const [transcript, setTranscript] = useState<string | null>(null);
  const [assistantCaption, setAssistantCaption] = useState<string | null>(null);
  const [actions, setActions] = useState<KitchenVoiceAction[]>([]);
  const [history, setHistory] = useState<KitchenVoiceTurn[]>([]);
  const [error, setError] = useState<string | null>(null);

  const sessionActiveRef = useRef(false);
  const heardSpeechRef = useRef(false);
  const lastLoudAtRef = useRef(0);
  const vadFiredRef = useRef(false);
  const historyRef = useRef<KitchenVoiceTurn[]>([]);
  const actionsRef = useRef<KitchenVoiceAction[]>([]);
  const mutedRef = useRef(false);
  const nativePlayerRef = useRef<AudioPlayer | null>(null);
  const nativeTempFileRef = useRef<FileSystem.File | null>(null);
  const webAudioRef = useRef<{ pause: () => void; src: string } | null>(null);
  const playbackResolveRef = useRef<(() => void) | null>(null);
  const modeRef = useRef<VoiceModeState>("idle");

  // Animated Orb drivers
  const breathAnim = useRef(new Animated.Value(0)).current;
  const meterAnim = useRef(new Animated.Value(0)).current;
  const spinAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    historyRef.current = history;
  }, [history]);

  useEffect(() => {
    actionsRef.current = actions;
  }, [actions]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  // Smooth continuous orb animation per state
  useEffect(() => {
    breathAnim.stopAnimation();
    spinAnim.stopAnimation();

    const breathLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(breathAnim, {
          toValue: 1,
          duration: mode === "thinking" ? 550 : mode === "speaking" ? 700 : 1800,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(breathAnim, {
          toValue: 0,
          duration: mode === "thinking" ? 550 : mode === "speaking" ? 700 : 1800,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    breathLoop.start();

    const ringLoop = Animated.loop(
      Animated.timing(spinAnim, {
        toValue: 1,
        duration: mode === "thinking" ? 1400 : 4200,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    ringLoop.start();

    return () => {
      breathLoop.stop();
      ringLoop.stop();
    };
  }, [breathAnim, mode, spinAnim]);

  // Reactive meter scale while listening
  useEffect(() => {
    if (mode !== "listening") {
      Animated.timing(meterAnim, {
        toValue: 0,
        duration: 180,
        useNativeDriver: true,
      }).start();
      return;
    }
    const db = typeof recorderState.metering === "number" ? recorderState.metering : -60;
    const normalized = Math.max(0, Math.min(1, (db + 55) / 45));
    Animated.timing(meterAnim, {
      toValue: normalized,
      duration: 160,
      useNativeDriver: true,
    }).start();
  }, [meterAnim, mode, recorderState.metering]);

  const stopPlayback = useCallback(() => {
    if (playbackResolveRef.current) {
      const done = playbackResolveRef.current;
      playbackResolveRef.current = null;
      done();
    }
    try {
      Speech.stop();
    } catch {
      // ignore
    }
    if (webAudioRef.current) {
      try {
        webAudioRef.current.pause();
        webAudioRef.current.src = "";
      } catch {
        // ignore
      }
      webAudioRef.current = null;
    }
    if (nativePlayerRef.current) {
      try {
        nativePlayerRef.current.pause();
        nativePlayerRef.current.remove();
      } catch {
        // ignore
      }
      nativePlayerRef.current = null;
    }
    if (nativeTempFileRef.current) {
      try {
        if (nativeTempFileRef.current.exists) {
          nativeTempFileRef.current.delete();
        }
      } catch {
        // ignore
      }
      nativeTempFileRef.current = null;
    }
  }, []);

  const stopRecordingQuietly = useCallback(async () => {
    if (recorderState.isRecording || recorder.isRecording) {
      try {
        await recorder.stop();
      } catch {
        // ignore
      }
    }
  }, [recorder, recorderState.isRecording]);

  const playAssistantReply = useCallback(
    async (text: string, audioBase64?: string, audioMime?: string) => {
      if (mutedRef.current || !sessionActiveRef.current) return;

      setMode("speaking");

      if (audioBase64) {
        const mime = audioMime || "audio/wav";
        if (Platform.OS === "web" && typeof window !== "undefined") {
          const WebAudioCtor = (
            window as unknown as {
              Audio?: new (src?: string) => {
                play: () => Promise<void>;
                pause: () => void;
                src: string;
                onended: (() => void) | null;
                onerror: (() => void) | null;
              };
            }
          ).Audio;
          if (WebAudioCtor) {
            await new Promise<void>((resolve) => {
              let settled = false;
              const finish = () => {
                if (settled) return;
                settled = true;
                playbackResolveRef.current = null;
                webAudioRef.current = null;
                resolve();
              };
              playbackResolveRef.current = finish;
              const el = new WebAudioCtor(`data:${mime};base64,${audioBase64}`);
              webAudioRef.current = el;
              el.onended = finish;
              el.onerror = finish;
              el.play().catch(finish);
            });
            return;
          }
        } else {
          try {
            await AudioModule.setAudioModeAsync({
              allowsRecording: false,
              playsInSilentMode: true,
            });
            const ext = mime.includes("mpeg") || mime.includes("mp3") ? "mp3" : "wav";
            const file = new FileSystem.File(
              FileSystem.Paths.cache,
              `sarai-voice-reply-${Date.now()}.${ext}`,
            );
            await file.write(base64ToBytes(audioBase64));
            nativeTempFileRef.current = file;

            await new Promise<void>((resolve) => {
              let settled = false;
              let fallbackTimer: ReturnType<typeof setTimeout> | undefined;
              const player = createAudioPlayer({ uri: file.uri }, { updateInterval: 150 });
              nativePlayerRef.current = player;

              const finish = () => {
                if (settled) return;
                settled = true;
                if (fallbackTimer) clearTimeout(fallbackTimer);
                playbackResolveRef.current = null;
                try {
                  sub.remove();
                } catch {
                  // ignore
                }
                try {
                  player.remove();
                } catch {
                  // ignore
                }
                nativePlayerRef.current = null;
                try {
                  if (file.exists) file.delete();
                } catch {
                  // ignore
                }
                nativeTempFileRef.current = null;
                resolve();
              };

              playbackResolveRef.current = finish;
              const sub = player.addListener("playbackStatusUpdate", (st) => {
                if (st.didJustFinish) finish();
              });
              fallbackTimer = setTimeout(finish, 20_000);
              player.play();
            });
            return;
          } catch {
            // Fall through cleanly to offline expo-speech
          }
        }
      }

      if (!text.trim() || !sessionActiveRef.current) return;
      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          playbackResolveRef.current = null;
          resolve();
        };
        playbackResolveRef.current = finish;
        try {
          Speech.speak(text, {
            language: "hi-IN",
            rate: 1.0,
            onDone: finish,
            onStopped: finish,
            onError: finish,
          });
        } catch {
          finish();
        }
      });
    },
    [],
  );

  const resetAndClose = useCallback(() => {
    sessionActiveRef.current = false;
    stopPlayback();
    void stopRecordingQuietly();
    setMode("idle");
    setShowKeyboard(false);
    setTextDraft("");
    setTranscript(null);
    setAssistantCaption(null);
    setActions([]);
    setHistory([]);
    setError(null);
    onClose();
  }, [onClose, stopPlayback, stopRecordingQuietly]);

  const startListening = useCallback(async () => {
    if (!sessionActiveRef.current) return;
    setError(null);
    stopPlayback();
    vadFiredRef.current = false;
    heardSpeechRef.current = false;
    lastLoudAtRef.current = Date.now();

    if (
      Platform.OS === "web" &&
      (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia)
    ) {
      setError("Browser mic requires localhost or HTTPS. Tap the keyboard button to type.");
      setMode("idle");
      return;
    }

    try {
      const perm = await AudioModule.requestRecordingPermissionsAsync();
      if (!perm.granted) {
        setError("Microphone permission denied. Allow mic access in Settings.");
        setMode("idle");
        return;
      }
      if (!sessionActiveRef.current) return;
      if (Platform.OS !== "web") {
        await AudioModule.setAudioModeAsync({
          allowsRecording: true,
          playsInSilentMode: true,
        });
      }
      await recorder.prepareToRecordAsync();
      if (!sessionActiveRef.current) return;
      recorder.record();
      setMode("listening");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start microphone.");
      setMode("idle");
    }
  }, [recorder, stopPlayback]);

  const applyConfirmedActions = useCallback(
    async (
      targetActions: KitchenVoiceAction[],
      spokenAfter?: string,
      audioBase64?: string,
      audioMime?: string,
    ) => {
      if (targetActions.length === 0) return;
      setMode("applying");
      setError(null);
      const res = await applyVoiceActions(hotelId, targetActions);
      if (res.errors.length > 0) {
        setError(res.errors.join(" · "));
      }
      const parts: string[] = [];
      if (res.applied > 0) parts.push(`${res.applied} updated`);
      if (res.scheduled > 0) parts.push(`${res.scheduled} scheduled`);
      if (parts.length > 0) {
        const doneText = spokenAfter ?? `Ho gaya! ${parts.join(", ")}.`;
        setAssistantCaption(doneText);
        if (!mutedRef.current) {
          await playAssistantReply(doneText, audioBase64, audioMime);
        }
        onApplied(`Kitchen updated: ${parts.join(", ")}.`);
        resetAndClose();
      } else {
        setMode("idle");
      }
    },
    [hotelId, onApplied, playAssistantReply, resetAndClose],
  );

  const processResponse = useCallback(
    async (params: { audioBase64?: string; mimeType?: SupportedVoiceMimeType; textCommand?: string }) => {
      setMode("thinking");
      setError(null);
      const res = await invokeKitchenVoiceParse({
        hotelId,
        board,
        audioBase64: params.audioBase64,
        mimeType: params.mimeType,
        textCommand: params.textCommand,
        history: historyRef.current,
        pendingActions: actionsRef.current,
        wantTts: !mutedRef.current,
      });

      if (!sessionActiveRef.current) return;

      if (!res.ok) {
        setError(res.message);
        setMode("idle");
        return;
      }

      const data = res.data;
      const userText = data.transcript || params.textCommand || "";
      const replyText = data.reply_text || data.summary;
      const convState = data.conversation_state ?? (data.actions.length > 0 ? "confirm" : "clarify");

      if (userText) setTranscript(userText);
      setAssistantCaption(replyText);
      setActions(data.actions);
      setHistory((prev) => [
        ...prev.slice(-8),
        ...(userText ? [{ role: "user" as const, text: userText }] : []),
        { role: "assistant" as const, text: replyText },
      ]);

      if (convState === "apply_now" && data.actions.length > 0) {
        await applyConfirmedActions(
          data.actions,
          replyText,
          data.reply_audio_base64,
          data.reply_audio_mime,
        );
        return;
      }

      await playAssistantReply(replyText, data.reply_audio_base64, data.reply_audio_mime);

      if (!sessionActiveRef.current) return;
      if (convState === "done") {
        setMode("idle");
      } else if (!showKeyboard) {
        // Hands-free conversational loop: listen automatically for the cook's answer!
        void startListening();
      } else {
        setMode("idle");
      }
    },
    [applyConfirmedActions, board, hotelId, playAssistantReply, showKeyboard, startListening],
  );

  const stopAndSendRecording = useCallback(async () => {
    if (vadFiredRef.current) return;
    vadFiredRef.current = true;
    try {
      await recorder.stop();
      const uri = recorder.uri;
      if (!uri) {
        setMode("idle");
        return;
      }
      setMode("thinking");
      const { base64, mimeType } = await readRecordedAudioAsBase64(uri);
      if (!sessionActiveRef.current) return;
      await processResponse({ audioBase64: base64, mimeType });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not process audio.");
      setMode("idle");
    }
  }, [processResponse, recorder]);

  // Hands-free Silence Detection (VAD) while listening
  useEffect(() => {
    if (mode !== "listening" || !recorderState.isRecording || vadFiredRef.current) return;
    const db = typeof recorderState.metering === "number" ? recorderState.metering : -60;
    const now = Date.now();
    if (db >= VAD_SPEECH_DB) {
      heardSpeechRef.current = true;
      lastLoudAtRef.current = now;
    } else if (
      heardSpeechRef.current &&
      recorderState.durationMillis >= VAD_MIN_CLIP_MS &&
      db <= VAD_SILENCE_DB &&
      now - lastLoudAtRef.current >= VAD_SILENCE_MS
    ) {
      void stopAndSendRecording();
    }
  }, [
    mode,
    recorderState.durationMillis,
    recorderState.isRecording,
    recorderState.metering,
    stopAndSendRecording,
  ]);

  // Auto-open live session when modal becomes visible
  useEffect(() => {
    if (!visible) {
      sessionActiveRef.current = false;
      return;
    }
    sessionActiveRef.current = true;
    setShowKeyboard(false);
    setError(null);
    setTranscript(null);
    setAssistantCaption("Namaste! Boliye aaj kitchen mein kya update karna hai?");
    setActions([]);
    setHistory([]);
    // Auto-start listening cleanly once modal mounts
    const timer = setTimeout(() => {
      if (sessionActiveRef.current && !showKeyboard) {
        void startListening();
      }
    }, 350);
    return () => {
      clearTimeout(timer);
      sessionActiveRef.current = false;
      stopPlayback();
      void stopRecordingQuietly();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const handleOrbPress = () => {
    if (mode === "thinking" || mode === "applying") return;
    if (mode === "listening") {
      void stopAndSendRecording();
      return;
    }
    if (mode === "speaking") {
      stopPlayback();
      void startListening();
      return;
    }
    void startListening();
  };

  const handleSendText = async (override?: string) => {
    const command = (override ?? textDraft).trim();
    if (!command || mode === "thinking" || mode === "applying") return;
    setTextDraft("");
    stopPlayback();
    await stopRecordingQuietly();
    await processResponse({ textCommand: command });
  };

  const toggleDuration = (idx: number) => {
    setActions((prev) =>
      prev.map((a, i) => {
        if (i !== idx) return a;
        if (
          a.kind === "category_override" &&
          a.override_status !== "force_open_today" &&
          a.override_status !== "normal"
        ) {
          const next = a.override_status === "closed_today" ? "closed_indefinite" : "closed_today";
          return {
            ...a,
            override_status: next,
            label: a.label.replace(
              /OFF Today \(4 AM\)|OFF · Off-Season|OFF · Until Date/g,
              next === "closed_indefinite" ? "OFF · Off-Season" : "OFF Today (4 AM)",
            ),
          };
        }
        if ((a.kind === "item_availability" || a.kind === "ingredient_toggle") && !a.is_available) {
          const next = a.off_duration === "indefinite" ? "today" : "indefinite";
          return {
            ...a,
            off_duration: next,
            label: a.label.replace(
              /OFF Today|OFF · Off-Season/g,
              next === "indefinite" ? "OFF · Off-Season" : "OFF Today",
            ),
          };
        }
        return a;
      }),
    );
  };

  const palette = getOrbPalette(mode);
  const coreScale = Animated.add(
    breathAnim.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1.07] }),
    meterAnim.interpolate({ inputRange: [0, 1], outputRange: [0, 0.24] }),
  );
  const outerScale = Animated.add(
    breathAnim.interpolate({ inputRange: [0, 1], outputRange: [1.0, 1.18] }),
    meterAnim.interpolate({ inputRange: [0, 1], outputRange: [0, 0.36] }),
  );
  const ringRotate = spinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "360deg"],
  });

  return (
    <Modal visible={visible} animationType="fade" onRequestClose={resetAndClose}>
      <SafeAreaView style={styles.screen} edges={["top", "bottom", "left", "right"]}>
        {/* Top Minimal Header */}
        <View style={styles.topBar}>
          <View>
            <Text style={styles.brand}>SARAI LIVE VOICE</Text>
            <Text style={styles.subBrand}>
              {mode === "listening" && recorderState.durationMillis > 0
                ? `${Math.floor(recorderState.durationMillis / 1000)}s · HANDS-FREE`
                : "HINDI · HINGLISH · ENGLISH"}
            </Text>
          </View>
          <Pressable
            onPress={() => {
              const next = !muted;
              setMuted(next);
              if (next) stopPlayback();
            }}
            style={styles.topIconBtn}
            accessibilityLabel={muted ? "Unmute assistant voice" : "Mute assistant voice"}
          >
            {muted ? (
              <VolumeX size={18} color="#A1A1AA" />
            ) : (
              <Volume2 size={18} color="#FFFFFF" />
            )}
          </Pressable>
        </View>

        {/* Center ChatGPT-Style Voice Orb Stage */}
        <View style={styles.centerStage}>
          <Pressable
            onPress={handleOrbPress}
            style={styles.orbTouch}
            accessibilityLabel={palette.label}
          >
            <Animated.View
              style={[
                styles.orbHalo,
                { backgroundColor: palette.halo, transform: [{ scale: outerScale }] },
              ]}
            />
            <Animated.View
              style={[
                styles.orbRing,
                {
                  borderColor: palette.outer,
                  transform: [{ scale: outerScale }, { rotate: ringRotate }],
                },
              ]}
            />
            <Animated.View
              style={[
                styles.orbOuter,
                { backgroundColor: palette.outer, transform: [{ scale: coreScale }] },
              ]}
            />
            <Animated.View
              style={[
                styles.orbCore,
                { backgroundColor: palette.core, shadowColor: palette.mid, transform: [{ scale: coreScale }] },
              ]}
            >
              {mode === "thinking" || mode === "applying" ? (
                <ActivityIndicator size="large" color="#0A0A0A" />
              ) : null}
            </Animated.View>
          </Pressable>

          <Text style={[styles.stateLabel, { color: palette.mid, fontFamily: fonts.bold }]}>{palette.label}</Text>
          <Text style={[styles.stateHint, { fontFamily: fonts.medium }]}>{palette.hint}</Text>

          {/* Live Captions */}
          <View style={styles.captionsBox}>
            {transcript ? (
              <Text style={[styles.userCaption, { fontFamily: fonts.medium }]} numberOfLines={2}>
                “{transcript}”
              </Text>
            ) : null}
            {assistantCaption ? (
              <Text style={[styles.assistantCaption, { fontFamily: fonts.bold }]} numberOfLines={4}>
                {assistantCaption}
              </Text>
            ) : null}
            {error ? <Text style={[styles.errorCaption, { fontFamily: fonts.semibold }]}>{error}</Text> : null}
          </View>
        </View>

        {/* Pending Action Cards Tray (Above Dock) */}
        {actions.length > 0 ? (
          <View style={styles.tray}>
            <ScrollView style={{ maxHeight: 150 }} contentContainerStyle={{ gap: 6 }}>
              {actions.map((action, idx) => {
                const isScheduled = "effective_at_iso" in action && Boolean(action.effective_at_iso);
                const canToggleDur =
                  (action.kind === "category_override" &&
                    action.override_status !== "force_open_today" &&
                    action.override_status !== "normal") ||
                  ((action.kind === "item_availability" || action.kind === "ingredient_toggle") &&
                    !action.is_available);

                return (
                  <View key={`${action.kind}-${idx}`} style={styles.actionCard}>
                    <View style={{ flex: 1 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 5, marginBottom: 2 }}>
                        {isScheduled ? (
                          <Clock size={11} color="#60A5FA" />
                        ) : action.kind === "item_fresh" ? (
                          <Flame size={11} color="#FBBF24" />
                        ) : null}
                        <Text style={styles.actionTag}>
                          {isScheduled
                            ? "SCHEDULED"
                            : action.kind === "item_stock"
                              ? action.stock_remaining === null
                                ? "UNLIMITED"
                                : `${action.stock_remaining} LEFT`
                              : action.kind === "item_fresh"
                                ? action.is_featured_fresh
                                  ? "FRESH NOW"
                                  : "REMOVE FRESH"
                                : action.kind === "kitchen_delay" && action.delay_minutes === 0
                                  ? "CLEAR DELAY"
                                  : action.kind === "announcement" && action.clear
                                    ? "CLEAR BANNER"
                                    : action.kind === "category_override" && action.override_status === "normal"
                                      ? "REOPEN"
                                      : "UPDATE"}
                        </Text>
                      </View>
                      <Text style={styles.actionLabel}>{action.label}</Text>
                      {canToggleDur ? (
                        <Pressable onPress={() => toggleDuration(idx)}>
                          <Text style={styles.switchDur}>Switch: Today (4 AM) ↔ Off-Season</Text>
                        </Pressable>
                      ) : null}
                    </View>
                    <Pressable
                      onPress={() => setActions((prev) => prev.filter((_, i) => i !== idx))}
                      style={styles.cardRemove}
                    >
                      <X size={13} color="#A1A1AA" />
                    </Pressable>
                  </View>
                );
              })}
            </ScrollView>

            <Pressable
              disabled={mode === "applying"}
              onPress={() => void applyConfirmedActions(actionsRef.current)}
              style={[styles.applyBtn, mode === "applying" && { opacity: 0.6 }]}
            >
              <Check size={16} color="#0A0A0A" />
              <Text style={styles.applyBtnText}>
                {mode === "applying"
                  ? "UPDATING..."
                  : `THEEK HAI · APPLY ALL (${actions.length})`}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {/* Optional Keyboard Drawer */}
        {showKeyboard ? (
          <View style={styles.keyboardTray}>
            <View style={styles.inputRow}>
              <TextInput
                style={styles.textInput}
                value={textDraft}
                onChangeText={setTextDraft}
                placeholder="Type or dictate kitchen update..."
                placeholderTextColor="#71717A"
                onSubmitEditing={() => void handleSendText()}
                returnKeyType="send"
              />
              <Pressable
                disabled={!textDraft.trim() || mode === "thinking"}
                onPress={() => void handleSendText()}
                style={[styles.sendBtn, (!textDraft.trim() || mode === "thinking") && { opacity: 0.45 }]}
              >
                <Send size={15} color="#0A0A0A" />
              </Pressable>
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
              {KITCHEN_VOICE_EXAMPLES.map((ex) => (
                <Pressable
                  key={ex}
                  onPress={() => void handleSendText(ex)}
                  style={styles.exampleChip}
                >
                  <Text style={styles.exampleText}>{ex}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        ) : null}

        {/* ChatGPT-Style Bottom Circular Control Dock */}
        <View style={styles.dock}>
          <Pressable
            onPress={() => {
              const next = !showKeyboard;
              setShowKeyboard(next);
              if (next && modeRef.current === "listening") {
                void stopRecordingQuietly();
                setMode("idle");
              }
            }}
            style={[styles.dockBtn, showKeyboard && styles.dockBtnActive]}
            accessibilityLabel="Toggle keyboard input"
          >
            <Keyboard size={22} color={showKeyboard ? "#0A0A0A" : "#FFFFFF"} />
          </Pressable>

          <Pressable
            onPress={handleOrbPress}
            disabled={mode === "thinking" || mode === "applying"}
            style={[
              styles.dockMainBtn,
              mode === "listening" && styles.dockMainListening,
              mode === "speaking" && styles.dockMainSpeaking,
            ]}
            accessibilityLabel={mode === "listening" ? "Stop and send" : "Speak"}
          >
            {mode === "listening" ? (
              <Square size={22} color="#0A0A0A" fill="#0A0A0A" />
            ) : (
              <Mic size={26} color="#0A0A0A" />
            )}
          </Pressable>

          <Pressable
            onPress={resetAndClose}
            style={styles.dockEndBtn}
            accessibilityLabel="Close voice assistant"
          >
            <X size={24} color="#FFFFFF" />
          </Pressable>
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#0A0A0A" },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 6,
  },
  brand: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 1.8,
    color: "#FFFFFF",
  },
  subBrand: {
    fontFamily: "JetBrainsMono_500Medium",
    fontSize: 9,
    letterSpacing: 1.1,
    color: "#71717A",
    marginTop: 2,
  },
  topIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#18181B",
    borderWidth: 1,
    borderColor: "#27272A",
    alignItems: "center",
    justifyContent: "center",
  },
  centerStage: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  orbTouch: {
    width: 240,
    height: 240,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 14,
  },
  orbHalo: {
    position: "absolute",
    width: 224,
    height: 224,
    borderRadius: 112,
  },
  orbRing: {
    position: "absolute",
    width: 194,
    height: 194,
    borderRadius: 97,
    borderWidth: 2,
    borderStyle: "dashed",
  },
  orbOuter: {
    position: "absolute",
    width: 164,
    height: 164,
    borderRadius: 82,
  },
  orbCore: {
    width: 122,
    height: 122,
    borderRadius: 61,
    alignItems: "center",
    justifyContent: "center",
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.65,
    shadowRadius: 28,
    elevation: 16,
  },
  stateLabel: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 2,
    marginBottom: 4,
  },
  stateHint: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 12,
    color: "#71717A",
    textAlign: "center",
  },
  captionsBox: {
    marginTop: 18,
    minHeight: 86,
    maxWidth: 340,
    alignItems: "center",
    gap: 8,
  },
  userCaption: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 13,
    color: "#A1A1AA",
    textAlign: "center",
  },
  assistantCaption: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 16,
    lineHeight: 22,
    color: "#FFFFFF",
    textAlign: "center",
  },
  errorCaption: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: "#FCA5A5",
    textAlign: "center",
    marginTop: 2,
  },
  tray: {
    paddingHorizontal: 16,
    paddingBottom: 10,
    gap: 8,
  },
  actionCard: {
    backgroundColor: "#18181B",
    borderWidth: 1,
    borderColor: "#27272A",
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    borderRadius: SARAI_RADIUS.none,
  },
  actionTag: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9,
    letterSpacing: 1,
    color: "#FCD34D",
  },
  actionLabel: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 13,
    color: "#FFFFFF",
  },
  switchDur: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 9,
    color: "#93C5FD",
    marginTop: 4,
  },
  cardRemove: {
    padding: 4,
    borderWidth: 1,
    borderColor: "#3F3F46",
  },
  applyBtn: {
    backgroundColor: "#22C55E",
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    borderRadius: SARAI_RADIUS.none,
  },
  applyBtnText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 1,
    color: "#0A0A0A",
  },
  keyboardTray: {
    paddingHorizontal: 16,
    paddingBottom: 10,
    gap: 8,
  },
  inputRow: {
    flexDirection: "row",
    gap: 8,
  },
  textInput: {
    flex: 1,
    height: 44,
    backgroundColor: "#18181B",
    borderWidth: 1,
    borderColor: "#3F3F46",
    paddingHorizontal: 12,
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 13,
    color: "#FFFFFF",
  },
  sendBtn: {
    width: 44,
    height: 44,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  exampleChip: {
    backgroundColor: "#18181B",
    borderWidth: 1,
    borderColor: "#27272A",
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  exampleText: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 11,
    color: "#D4D4D8",
  },
  dock: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-evenly",
    paddingHorizontal: 28,
    paddingTop: 10,
    paddingBottom: 22,
  },
  dockBtn: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: "#18181B",
    borderWidth: 1,
    borderColor: "#27272A",
    alignItems: "center",
    justifyContent: "center",
  },
  dockBtnActive: {
    backgroundColor: "#FFFFFF",
    borderColor: "#FFFFFF",
  },
  dockMainBtn: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  dockMainListening: {
    backgroundColor: "#38BDF8",
  },
  dockMainSpeaking: {
    backgroundColor: "#F59E0B",
  },
  dockEndBtn: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: "#DC2626",
    alignItems: "center",
    justifyContent: "center",
  },
});
