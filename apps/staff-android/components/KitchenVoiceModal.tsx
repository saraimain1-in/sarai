import { useState } from "react";
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  AudioModule,
  RecordingPresets,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import * as FileSystem from "expo-file-system";
import { Check, Clock, Flame, Mic, Square, X } from "lucide-react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  type KitchenMenuBoardPayload,
  type KitchenVoiceAction,
} from "@sarai/shared";
import {
  KITCHEN_VOICE_EXAMPLES,
  applyVoiceActions,
  invokeKitchenVoiceParse,
  normalizeRecordedMimeType,
  type SupportedVoiceMimeType,
} from "../lib/kitchen-voice";

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.byteLength; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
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

interface KitchenVoiceModalProps {
  visible: boolean;
  hotelId: string;
  board: KitchenMenuBoardPayload;
  onClose: () => void;
  onApplied: (summary: string) => void;
}

export function KitchenVoiceModal({
  visible,
  hotelId,
  board,
  onClose,
  onApplied,
}: KitchenVoiceModalProps) {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useAudioRecorderState(recorder, 250);

  const [textDraft, setTextDraft] = useState("");
  const [parsing, setParsing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [transcript, setTranscript] = useState<string | null>(null);
  const [actions, setActions] = useState<KitchenVoiceAction[]>([]);
  const [sourceTag, setSourceTag] = useState<"gemini" | "local_fallback" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const resetAndClose = () => {
    if (recorderState.isRecording || recorder.isRecording) {
      void recorder.stop().catch(() => {});
    }
    setTextDraft("");
    setTranscript(null);
    setActions([]);
    setSourceTag(null);
    setError(null);
    onClose();
  };

  const handleToggleRecord = async () => {
    setError(null);
    const currentlyRecording = recorderState.isRecording || recorder.isRecording;
    try {
      if (currentlyRecording) {
        await recorder.stop();
        const uri = recorder.uri;
        if (!uri) {
          setError("No audio recorded. Please try again.");
          return;
        }
        setParsing(true);
        const { base64, mimeType } = await readRecordedAudioAsBase64(uri);
        const res = await invokeKitchenVoiceParse({
          hotelId,
          board,
          audioBase64: base64,
          mimeType,
        });
        if (!res.ok) {
          setError(res.message);
          return;
        }
        setTranscript(res.data.transcript);
        setActions(res.data.actions);
        setSourceTag(res.data.source ?? "gemini");
        if (res.data.actions.length === 0) {
          setError(res.data.summary);
        }
      } else {
        if (
          Platform.OS === "web" &&
          (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia)
        ) {
          setError(
            "Browser microphone requires http://localhost:8081 or HTTPS. Open on localhost or type your command below.",
          );
          return;
        }
        const perm = await AudioModule.requestRecordingPermissionsAsync();
        if (!perm.granted) {
          setError(
            "Microphone permission denied. Allow mic access in your browser/phone Settings.",
          );
          return;
        }
        if (Platform.OS !== "web") {
          await AudioModule.setAudioModeAsync({
            allowsRecording: true,
            playsInSilentMode: true,
          });
        }
        await recorder.prepareToRecordAsync();
        recorder.record();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record audio.");
    } finally {
      setParsing(false);
    }
  };

  const handleParseText = async (input?: string) => {
    const command = (input ?? textDraft).trim();
    if (!command) return;
    setTextDraft(command);
    setError(null);
    setParsing(true);
    try {
      const res = await invokeKitchenVoiceParse({
        hotelId,
        board,
        textCommand: command,
      });
      if (!res.ok) {
        setError(res.message);
        return;
      }
      setTranscript(res.data.transcript);
      setActions(res.data.actions);
      setSourceTag(res.data.source ?? "local_fallback");
      if (res.data.actions.length === 0) {
        setError(res.data.summary);
      }
    } finally {
      setParsing(false);
    }
  };

  const toggleDuration = (idx: number) => {
    setActions((prev) =>
      prev.map((a, i) => {
        if (i !== idx) return a;
        if (a.kind === "category_override" && a.override_status !== "force_open_today" && a.override_status !== "normal") {
          const next = a.override_status === "closed_today" ? "closed_indefinite" : "closed_today";
          return {
            ...a,
            override_status: next,
            label: a.label
              .replace(/OFF Today \(4 AM\)|OFF · Off-Season|OFF · Until Date/g, next === "closed_indefinite" ? "OFF · Off-Season" : "OFF Today (4 AM)"),
          };
        }
        if ((a.kind === "item_availability" || a.kind === "ingredient_toggle") && !a.is_available) {
          const next = a.off_duration === "indefinite" ? "today" : "indefinite";
          return {
            ...a,
            off_duration: next,
            label: a.label
              .replace(/OFF Today|OFF · Off-Season/g, next === "indefinite" ? "OFF · Off-Season" : "OFF Today"),
          };
        }
        return a;
      }),
    );
  };

  const handleApplyAll = async () => {
    if (actions.length === 0) return;
    setApplying(true);
    setError(null);
    try {
      const res = await applyVoiceActions(hotelId, actions);
      if (res.errors.length > 0) {
        setError(res.errors.join(" · "));
      }
      const parts: string[] = [];
      if (res.applied > 0) parts.push(`${res.applied} updated`);
      if (res.scheduled > 0) parts.push(`${res.scheduled} scheduled`);
      if (parts.length > 0) {
        onApplied(`Kitchen updated: ${parts.join(", ")}.`);
        resetAndClose();
      }
    } finally {
      setApplying(false);
    }
  };

  const getBadgeTone = (action: KitchenVoiceAction) => {
    if ("effective_at_iso" in action && action.effective_at_iso) {
      return { bg: "#EFF6FF", border: "#93C5FD", fg: "#1D4ED8", tag: "SCHEDULED" };
    }
    if (action.kind === "item_fresh" && action.is_featured_fresh) {
      return { bg: "#FFFBEB", border: "#F59E0B", fg: "#92400E", tag: "FRESH NOW" };
    }
    if (action.kind === "item_stock") {
      return { bg: "#FFFBEB", border: "#F59E0B", fg: "#92400E", tag: `${action.stock_remaining} LEFT` };
    }
    if (
      (action.kind === "item_availability" && action.is_available) ||
      (action.kind === "ingredient_toggle" && action.is_available) ||
      (action.kind === "category_override" && action.override_status === "force_open_today") ||
      (action.kind === "night_lock" && action.accepting_live_orders)
    ) {
      return { bg: "#DCFCE7", border: "#86EFAC", fg: "#166534", tag: "ON" };
    }
    return { bg: "#FEF2F2", border: "#FCA5A5", fg: "#991B1B", tag: "OFF / UPDATE" };
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={resetAndClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.darkHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.eyebrow}>HINDI · HINGLISH · REGIONAL · ENGLISH</Text>
              <Text style={styles.title}>Speak Kitchen Update</Text>
            </View>
            <Pressable onPress={resetAndClose} style={styles.closeBtn}>
              <X size={18} color="#FFFFFF" />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.body}>
            {/* Giant Record Mic Button */}
            <Pressable
              onPress={() => void handleToggleRecord()}
              disabled={parsing || applying}
              style={[
                styles.micBtn,
                recorderState.isRecording && styles.micBtnRecording,
              ]}
            >
              {recorderState.isRecording ? (
                <Square size={26} color="#FFFFFF" fill="#FFFFFF" />
              ) : (
                <Mic size={28} color="#0A0A0A" />
              )}
              <Text
                style={[
                  styles.micBtnText,
                  recorderState.isRecording && { color: "#FFFFFF" },
                ]}
              >
                {recorderState.isRecording
                  ? `STOP & UNDERSTAND (${Math.floor(recorderState.durationMillis / 1000)}s)`
                  : "TAP TO SPEAK"}
              </Text>
            </Pressable>

            {/* Quick Type / Keyboard Dictation Fallback */}
            <Text style={styles.fieldLabel}>OR TYPE / KEYBOARD DICTATE</Text>
            <View style={styles.inputRow}>
              <TextInput
                style={styles.textInput}
                value={textDraft}
                onChangeText={setTextDraft}
                placeholder="e.g. Aaj mutton nahi hai, dal makhni fresh bana hai"
                placeholderTextColor="#71717A"
                multiline
              />
              <Pressable
                onPress={() => void handleParseText()}
                disabled={parsing || !textDraft.trim()}
                style={[styles.parseBtn, (!textDraft.trim() || parsing) && { opacity: 0.45 }]}
              >
                {parsing ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.parseBtnText}>CHECK</Text>
                )}
              </Pressable>
            </View>

            {/* Example Chips */}
            <View style={styles.examplesWrap}>
              {KITCHEN_VOICE_EXAMPLES.map((ex) => (
                <Pressable
                  key={ex}
                  onPress={() => void handleParseText(ex)}
                  style={styles.exampleChip}
                >
                  <Text style={styles.exampleText}>{ex}</Text>
                </Pressable>
              ))}
            </View>

            {error ? <Text style={styles.errorText}>{error}</Text> : null}

            {/* Confirmation Cards */}
            {actions.length > 0 ? (
              <View style={{ marginTop: 14 }}>
                <View style={styles.confirmHeader}>
                  <Text style={styles.fieldLabel}>
                    CONFIRM BEFORE APPLYING ({actions.length})
                  </Text>
                  {sourceTag ? (
                    <Text style={styles.sourcePill}>
                      {sourceTag === "gemini" ? "GEMINI AI" : "SMART LOCAL"}
                    </Text>
                  ) : null}
                </View>

                {transcript ? (
                  <Text style={styles.transcript}>“{transcript}”</Text>
                ) : null}

                {actions.map((action, idx) => {
                  const tone = getBadgeTone(action);
                  const canToggleDuration =
                    (action.kind === "category_override" &&
                      action.override_status !== "force_open_today" &&
                      action.override_status !== "normal") ||
                    ((action.kind === "item_availability" || action.kind === "ingredient_toggle") &&
                      !action.is_available);

                  return (
                    <View
                      key={`${action.kind}-${idx}`}
                      style={[
                        styles.card,
                        { backgroundColor: tone.bg, borderColor: tone.border },
                      ]}
                    >
                      <View style={{ flex: 1 }}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 4 }}>
                          {"effective_at_iso" in action && action.effective_at_iso ? (
                            <Clock size={12} color={tone.fg} />
                          ) : action.kind === "item_fresh" ? (
                            <Flame size={12} color={tone.fg} />
                          ) : null}
                          <Text style={[styles.cardTag, { color: tone.fg }]}>{tone.tag}</Text>
                        </View>
                        <Text style={styles.cardLabel}>{action.label}</Text>
                        {canToggleDuration ? (
                          <Pressable onPress={() => toggleDuration(idx)} style={styles.durBtn}>
                            <Text style={styles.durBtnText}>
                              TAP TO SWITCH: TODAY (4 AM) ↔ OFF-SEASON
                            </Text>
                          </Pressable>
                        ) : null}
                      </View>
                      <Pressable
                        onPress={() => setActions((prev) => prev.filter((_, i) => i !== idx))}
                        style={styles.removeBtn}
                      >
                        <X size={14} color="#52525B" />
                      </Pressable>
                    </View>
                  );
                })}

                <Pressable
                  onPress={() => void handleApplyAll()}
                  disabled={applying}
                  style={styles.applyBtn}
                >
                  <Check size={18} color="#FFFFFF" />
                  <Text style={styles.applyBtnText}>
                    {applying ? "APPLYING..." : `THEEK HAI · APPLY ALL (${actions.length})`}
                  </Text>
                </Pressable>
              </View>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.75)", justifyContent: "flex-end" },
  sheet: { maxHeight: "90%", backgroundColor: "#FFFFFF", borderTopWidth: 2, borderTopColor: "#0A0A0A" },
  darkHeader: {
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  eyebrow: { fontFamily: "JetBrainsMono_600SemiBold", fontSize: 9, letterSpacing: 1.2, color: "#A1A1AA" },
  title: { fontFamily: "PlusJakartaSans_800ExtraBold", fontSize: 20, color: "#FFFFFF", marginTop: 2 },
  closeBtn: { width: 34, height: 34, borderWidth: 1, borderColor: "#27272A", alignItems: "center", justifyContent: "center" },
  body: { padding: 16, paddingBottom: 32 },
  micBtn: {
    backgroundColor: "#FCD34D",
    borderWidth: 1,
    borderColor: "#0A0A0A",
    paddingVertical: 18,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginBottom: 14,
    borderRadius: SARAI_RADIUS.none,
  },
  micBtnRecording: { backgroundColor: "#B91C1C", borderColor: "#7F1D1D" },
  micBtnText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 12, letterSpacing: 1, color: "#0A0A0A" },
  fieldLabel: { fontFamily: "JetBrainsMono_700Bold", fontSize: 10, letterSpacing: 1.1, color: "#52525B", marginBottom: 6 },
  inputRow: { flexDirection: "row", gap: 8, marginBottom: 10 },
  textInput: {
    flex: 1,
    minHeight: 46,
    borderWidth: 1,
    borderColor: "#0A0A0A",
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 13,
    color: "#0D0D0D",
  },
  parseBtn: {
    backgroundColor: "#0A0A0A",
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  parseBtnText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 11, letterSpacing: 1, color: "#FFFFFF" },
  examplesWrap: { gap: 6, marginBottom: 8 },
  exampleChip: {
    borderWidth: 1,
    borderColor: "#E4E4E7",
    backgroundColor: "#FAFAFA",
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  exampleText: { fontFamily: "PlusJakartaSans_500Medium", fontSize: 11, color: "#52525B" },
  errorText: {
    marginTop: 8,
    padding: 10,
    backgroundColor: "#FEF2F2",
    borderWidth: 1,
    borderColor: "#FCA5A5",
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: "#991B1B",
  },
  confirmHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 6 },
  sourcePill: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: "#0D0D0D", backgroundColor: "#F4F4F5", paddingHorizontal: 6, paddingVertical: 2, borderWidth: 1, borderColor: "#D4D4D8" },
  transcript: { fontFamily: "PlusJakartaSans_500Medium", fontSize: 12, color: "#52525B", marginBottom: 10 },
  card: {
    borderWidth: 1,
    padding: 12,
    marginBottom: 8,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  cardTag: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, letterSpacing: 1 },
  cardLabel: { fontFamily: "PlusJakartaSans_700Bold", fontSize: 14, color: "#0D0D0D" },
  durBtn: { marginTop: 6, alignSelf: "flex-start", borderWidth: 1, borderColor: "#0A0A0A", paddingHorizontal: 6, paddingVertical: 3, backgroundColor: "#FFFFFF" },
  durBtnText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 9, color: "#0D0D0D" },
  removeBtn: { padding: 4, borderWidth: 1, borderColor: "#D4D4D8", backgroundColor: "#FFFFFF" },
  applyBtn: {
    marginTop: 8,
    backgroundColor: "#15803D",
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  applyBtnText: { fontFamily: "JetBrainsMono_700Bold", fontSize: 12, letterSpacing: 1, color: "#FFFFFF" },
});
