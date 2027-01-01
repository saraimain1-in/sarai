import { createElement, useCallback, useEffect, useRef, useState } from "react";
import { Modal, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { File as ExpoFsFile } from "expo-file-system";
import * as ImagePicker from "expo-image-picker";
import { Camera, FileText, Upload, X } from "lucide-react-native";
import { SARAI_COLORS, SARAI_RADIUS, SARAI_V2_COLORS, SARAI_V2_RADIUS } from "@sarai/shared";
import { useI18n } from "../lib/i18n";
import { KYC_FILE_ACCEPT } from "../lib/kyc-upload";

export interface PickedPhotoAsset {
  uri: string;
  mimeType: string;
  fileName?: string;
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
    input.accept = useCapture ? "image/*" : KYC_FILE_ACCEPT;
    if (useCapture) {
      input.setAttribute("capture", "environment");
    }
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return;
      const uri = URL.createObjectURL(file);
      onPickAsset({
        uri,
        mimeType: file.type || "",
        fileName: file.name,
        blob: file,
      });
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
        quality: 0.65,
      });
      if (res.canceled || !res.assets[0]) return;
      const asset = res.assets[0];
      onPickAsset({
        uri: asset.uri,
        mimeType: asset.mimeType || "image/jpeg",
        fileName: asset.fileName ?? undefined,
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

  const handleUploadDocument = async () => {
    setWebCamError(null);
    if (Platform.OS === "web") {
      triggerWebFileInput(false);
      return;
    }
    try {
      const res = await ExpoFsFile.pickFileAsync({
        mimeTypes: ["image/*", "application/pdf"],
      });
      if (res.canceled || !res.result) return;
      const pickedFile = res.result;
      onPickAsset({
        uri: pickedFile.uri,
        mimeType: pickedFile.type || "",
        fileName: pickedFile.name || undefined,
      });
      handleClose();
    } catch (err) {
      onError?.(err instanceof Error ? err.message : "Could not open file picker.");
    }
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
        quality: 0.65,
      });
      if (res.canceled || !res.assets[0]) return;
      const asset = res.assets[0];
      onPickAsset({
        uri: asset.uri,
        mimeType: asset.mimeType || "image/jpeg",
        fileName: asset.fileName ?? undefined,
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
              <X size={16} color={SARAI_V2_COLORS.inkPrimary} />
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
                    <Text style={styles.optionSubLight}>
                      {Platform.OS === "web"
                        ? "Photo (JPG/PNG/HEIC) or PDF · up to 25 MB"
                        : "Pick from phone gallery · up to 25 MB"}
                    </Text>
                  </View>
                </Pressable>

                {Platform.OS !== "web" ? (
                  <Pressable onPress={() => void handleUploadDocument()} style={styles.optionLight}>
                    <View style={styles.iconBoxLight}>
                      <FileText size={18} color={SARAI_COLORS.inkPrimary} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.optionTitleLight}>Upload PDF / Any File</Text>
                      <Text style={styles.optionSubLight}>
                        Aadhaar e-PDF, WhatsApp files, PNG, HEIC · up to 25 MB
                      </Text>
                    </View>
                  </Pressable>
                ) : null}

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
    backgroundColor: "rgba(15, 23, 42, 0.48)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  sheet: {
    width: "100%",
    maxWidth: 360,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.card,
    overflow: "hidden",
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: SARAI_V2_COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: SARAI_V2_COLORS.borderSubtle,
    paddingHorizontal: 16,
    paddingVertical: 13,
  },
  headerTitle: {
    flex: 1,
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 14,
    color: SARAI_V2_COLORS.inkPrimary,
    paddingRight: 8,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.subtle,
    alignItems: "center",
    justifyContent: "center",
  },
  body: { padding: 14 },
  optionPrimary: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    padding: 14,
    borderRadius: SARAI_V2_RADIUS.lg,
  },
  iconBoxDark: {
    width: 40,
    height: 40,
    borderRadius: SARAI_V2_RADIUS.md,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.2)",
  },
  optionTitleDark: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 13.5,
    color: "#FFFFFF",
  },
  optionSubDark: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 11.5,
    color: "rgba(255,255,255,0.88)",
    marginTop: 2,
  },
  optionLight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    padding: 14,
    borderRadius: SARAI_V2_RADIUS.lg,
  },
  iconBoxLight: {
    width: 40,
    height: 40,
    borderRadius: SARAI_V2_RADIUS.md,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
  },
  optionTitleLight: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 13.5,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  optionSubLight: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 11.5,
    color: SARAI_V2_COLORS.inkSecondary,
    marginTop: 2,
  },
  videoFrame: {
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    borderRadius: SARAI_V2_RADIUS.lg,
    backgroundColor: "#0F172A",
    overflow: "hidden",
  },
  camActions: { flexDirection: "row", gap: 8 },
  cancelBtn: {
    flex: 1,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.surface,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_V2_RADIUS.md,
  },
  cancelText: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 12.5,
    color: SARAI_V2_COLORS.inkPrimary,
  },
  captureBtn: {
    flex: 1.6,
    flexDirection: "row",
    gap: 6,
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    paddingVertical: 12,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: SARAI_V2_RADIUS.md,
  },
  captureText: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 12.5,
    color: "#FFFFFF",
  },
  warnBox: {
    borderWidth: 1,
    borderColor: "#FDE68A",
    borderRadius: SARAI_V2_RADIUS.md,
    backgroundColor: SARAI_V2_COLORS.amberSoft,
    padding: 10,
    gap: 8,
  },
  warnText: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 11.5,
    color: SARAI_V2_COLORS.amber,
  },
  fallbackBtn: {
    alignSelf: "flex-start",
    backgroundColor: SARAI_V2_COLORS.amber,
    borderRadius: SARAI_V2_RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  fallbackText: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 11,
    color: "#FFFFFF",
  },
});
