import { createElement, useCallback, useEffect, useRef, useState } from "react";
import { Modal, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { Camera, Upload, X } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";
import { useI18n } from "../lib/i18n";

export interface PickedPhotoAsset {
  uri: string;
  mimeType: string;
  blob?: Blob;
}

export interface PhotoSourceModalProps {
  visible: boolean;
  title: string;
  onPickAsset: (picked: PickedPhotoAsset) => void;
  onClose: () => void;
  onError?: (msg: string) => void;
}

export function PhotoSourceModal({
  visible,
  title,
  onPickAsset,
  onClose,
  onError,
}: PhotoSourceModalProps) {
  const { t } = useI18n();
  const [webCamActive, setWebCamActive] = useState(false);
  const [webCamError, setWebCamError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopWebStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setWebCamActive(false);
  }, []);

  useEffect(() => {
    if (!visible) {
      stopWebStream();
      setWebCamError(null);
    }
    return () => {
      stopWebStream();
    };
  }, [stopWebStream, visible]);

  const handleClose = () => {
    stopWebStream();
    setWebCamError(null);
    onClose();
  };

  const triggerWebFileInput = (useCapture: boolean) => {
    if (typeof document === "undefined") return;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = useCapture ? "image/*" : "image/jpeg,image/png,image/webp";
    if (useCapture) {
      input.setAttribute("capture", "environment");
    }
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const uri = URL.createObjectURL(file);
      onPickAsset({ uri, mimeType: file.type || "image/jpeg", blob: file });
      handleClose();
    };
    input.click();
  };

  const handleUseCamera = async () => {
    setWebCamError(null);
    if (Platform.OS === "web") {
      if (
        typeof navigator !== "undefined" &&
        navigator.mediaDevices &&
        typeof navigator.mediaDevices.getUserMedia === "function"
      ) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: "environment" },
            audio: false,
          });
          streamRef.current = stream;
          setWebCamActive(true);
          // Attach after video mounts
          setTimeout(() => {
            if (videoRef.current && streamRef.current) {
              videoRef.current.srcObject = streamRef.current;
              void videoRef.current.play().catch(() => {});
            }
          }, 50);
          return;
        } catch {
          setWebCamError(t("photo.cameraUnavailable"));
          triggerWebFileInput(true);
          return;
        }
      }
      setWebCamError(t("photo.cameraUnavailable"));
      triggerWebFileInput(true);
      return;
    }

    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        onError?.("Camera permission is required to capture ID photo.");
        return;
      }
      const res = await ImagePicker.launchCameraAsync({
        mediaTypes: ["images"],
        quality: 0.7,
      });
      if (res.canceled || !res.assets[0]) return;
      const asset = res.assets[0];
      onPickAsset({
        uri: asset.uri,
        mimeType: asset.mimeType || "image/jpeg",
      });
      handleClose();
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "Could not open camera.");
    }
  };

  const handleCaptureWebFrame = () => {
    const video = videoRef.current;
    if (!video || typeof document === "undefined") return;
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, width, height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const uri = URL.createObjectURL(blob);
        stopWebStream();
        onPickAsset({ uri, mimeType: "image/jpeg", blob });
        handleClose();
      },
      "image/jpeg",
      0.82,
    );
  };

  const handleUploadPhoto = async () => {
    setWebCamError(null);
    if (Platform.OS === "web") {
      triggerWebFileInput(false);
      return;
    }
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        onError?.("Photo library permission is needed to attach ID images.");
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        quality: 0.7,
      });
      if (res.canceled || !res.assets[0]) return;
      const asset = res.assets[0];
      onPickAsset({
        uri: asset.uri,
        mimeType: asset.mimeType || "image/jpeg",
      });
      handleClose();
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "Could not open gallery.");
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={handleClose}
    >
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {title}
            </Text>
            <Pressable onPress={handleClose} style={styles.closeBtn} accessibilityLabel={t("common.close")}>
              <X size={16} color="#FFFFFF" />
            </Pressable>
          </View>

          <View style={styles.body}>
            {webCamActive && Platform.OS === "web" ? (
              <View style={{ gap: 10 }}>
                <View style={styles.videoFrame}>
                  {createElement("video", {
                    ref: (el: HTMLVideoElement | null) => {
                      videoRef.current = el;
                      if (el && streamRef.current && el.srcObject !== streamRef.current) {
                        el.srcObject = streamRef.current;
                        void el.play().catch(() => {});
                      }
                    },
                    playsInline: true,
                    muted: true,
                    autoPlay: true,
                    style: {
                      width: "100%",
                      height: 220,
                      objectFit: "cover",
                      display: "block",
                      backgroundColor: "#0A0A0A",
                    },
                  })}
                </View>
                <View style={styles.camActions}>
                  <Pressable onPress={stopWebStream} style={styles.cancelBtn}>
                    <Text style={styles.cancelText}>{t("common.cancel")}</Text>
                  </Pressable>
                  <Pressable onPress={handleCaptureWebFrame} style={styles.captureBtn}>
                    <Camera size={14} color="#FFFFFF" />
                    <Text style={styles.captureText}>{t("photo.capture")}</Text>
                  </Pressable>
                </View>
              </View>
            ) : (
              <View style={{ gap: 10 }}>
                <Pressable onPress={() => void handleUseCamera()} style={styles.optionPrimary}>
                  <View style={styles.iconBoxDark}>
                    <Camera size={18} color="#FFFFFF" />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.optionTitleDark}>{t("photo.useCamera")}</Text>
                    <Text style={styles.optionSubDark}>{t("photo.useCameraSub")}</Text>
                  </View>
                </Pressable>

                <Pressable onPress={() => void handleUploadPhoto()} style={styles.optionLight}>
                  <View style={styles.iconBoxLight}>
                    <Upload size={18} color={SARAI_COLORS.inkPrimary} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.optionTitleLight}>{t("photo.uploadPhoto")}</Text>
                    <Text style={styles.optionSubLight}>{t("photo.uploadPhotoSub")}</Text>
                  </View>
                </Pressable>

                {webCamError ? (
                  <View style={styles.warnBox}>
                    <Text style={styles.warnText}>{webCamError}</Text>
                    <Pressable
                      onPress={() => triggerWebFileInput(true)}
                      style={styles.fallbackBtn}
                    >
                      <Text style={styles.fallbackText}>{t("photo.fallbackInput")}</Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(10, 10, 10, 0.72)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  sheet: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: "#FFFFFF",
    borderWidth: 2,
    borderColor: SARAI_COLORS.canvasDark,
    borderRadius: SARAI_RADIUS.none,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  headerTitle: {
    flex: 1,
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 11,
    letterSpacing: 1.1,
    color: "#FFFFFF",
    textTransform: "uppercase",
    paddingRight: 8,
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderWidth: 1,
    borderColor: "#3F3F46",
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  body: { padding: 14 },
  optionPrimary: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: SARAI_COLORS.canvasDark,
    borderWidth: 1.5,
    borderColor: SARAI_COLORS.canvasDark,
    padding: 14,
    borderRadius: SARAI_RADIUS.none,
  },
  iconBoxDark: {
    width: 40,
    height: 40,
    borderWidth: 1,
    borderColor: "#3F3F46",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#18181B",
  },
  optionTitleDark: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 12,
    letterSpacing: 0.7,
    color: "#FFFFFF",
  },
  optionSubDark: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 11,
    color: "#D4D4D8",
    marginTop: 2,
  },
  optionLight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: "#FFFFFF",
    borderWidth: 1.5,
    borderColor: SARAI_COLORS.canvasDark,
    padding: 14,
    borderRadius: SARAI_RADIUS.none,
  },
  iconBoxLight: {
    width: 40,
    height: 40,
    borderWidth: 1,
    borderColor: SARAI_COLORS.canvasDark,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#F4F4F5",
  },
  optionTitleLight: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 12,
    letterSpacing: 0.7,
    color: SARAI_COLORS.inkPrimary,
  },
  optionSubLight: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 11,
    color: SARAI_COLORS.inkSecondary,
    marginTop: 2,
  },
  videoFrame: {
    borderWidth: 2,
    borderColor: SARAI_COLORS.canvasDark,
    backgroundColor: "#0A0A0A",
    overflow: "hidden",
  },
  camActions: { flexDirection: "row", gap: 8 },
  cancelBtn: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: SARAI_COLORS.canvasDark,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  cancelText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10.5,
    color: SARAI_COLORS.inkPrimary,
  },
  captureBtn: {
    flex: 1.6,
    flexDirection: "row",
    gap: 6,
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_RADIUS.none,
  },
  captureText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 10.5,
    letterSpacing: 0.8,
    color: "#FFFFFF",
  },
  warnBox: {
    borderWidth: 1,
    borderColor: "#D97706",
    backgroundColor: "#FFFBEB",
    padding: 10,
    gap: 8,
  },
  warnText: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 11,
    color: "#92400E",
  },
  fallbackBtn: {
    alignSelf: "flex-start",
    backgroundColor: "#92400E",
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  fallbackText: {
    fontFamily: "JetBrainsMono_700Bold",
    fontSize: 9.5,
    color: "#FFFFFF",
  },
});
