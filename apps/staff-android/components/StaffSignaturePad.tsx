import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import Svg, { Path } from "react-native-svg";
import { SARAI_COLORS, SARAI_V2_COLORS, SARAI_V2_RADIUS } from "@sarai/shared";
import {
  encodeStrokesToPngBytes,
  pngBytesToDataUri,
  strokesToSvgPath,
  type SigStroke,
} from "../lib/signature-png";

export interface StaffSignatureExport {
  bytes: Uint8Array;
  blob: Blob | null;
  dataUri: string;
}

export interface StaffSignaturePadHandle {
  clear: () => void;
  exportSignature: () => Promise<StaffSignatureExport | null>;
}

interface StaffSignaturePadProps {
  strokes: SigStroke[];
  onChangeStrokes: (next: SigStroke[]) => void;
  label: string;
  clearLabel: string;
  hint: string;
  hasError?: boolean;
  errorText?: string;
}

const PAD_HEIGHT = 150;

export const StaffSignaturePad = forwardRef<
  StaffSignaturePadHandle,
  StaffSignaturePadProps
>(function StaffSignaturePad(
  {
    strokes,
    onChangeStrokes,
    label,
    clearLabel,
    hint,
    hasError = false,
    errorText,
  },
  ref,
) {
  const [padWidth, setPadWidth] = useState(320);
  const strokesRef = useRef<SigStroke[]>(strokes);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  useEffect(() => {
    strokesRef.current = strokes;
  }, [strokes]);

  const drawStrokesOnCanvas = useCallback(
    (list: SigStroke[]) => {
      if (Platform.OS !== "web") return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(240, Math.round(rect.width || padWidth));
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(PAD_HEIGHT * dpr);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, width, PAD_HEIGHT);
      ctx.strokeStyle = "#0F172A";
      ctx.lineWidth = 2.2;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      for (const stroke of list) {
        if (stroke.length === 0) continue;
        ctx.beginPath();
        ctx.moveTo(stroke[0]!.x, stroke[0]!.y);
        if (stroke.length === 1) {
          ctx.lineTo(stroke[0]!.x + 0.5, stroke[0]!.y + 0.5);
        } else {
          for (let i = 1; i < stroke.length; i += 1) {
            ctx.lineTo(stroke[i]!.x, stroke[i]!.y);
          }
        }
        ctx.stroke();
      }
    },
    [hasError, padWidth],
  );

  useEffect(() => {
    if (Platform.OS === "web") {
      drawStrokesOnCanvas(strokes);
    }
  }, [drawStrokesOnCanvas, strokes]);

  const clear = useCallback(() => {
    strokesRef.current = [];
    onChangeStrokes([]);
    if (Platform.OS === "web") {
      drawStrokesOnCanvas([]);
    }
  }, [drawStrokesOnCanvas, onChangeStrokes]);

  useImperativeHandle(
    ref,
    () => ({
      clear,
      exportSignature: async () => {
        const current = strokesRef.current;
        if (current.length === 0) return null;

        // Always produce valid PNG bytes via pure encoder (works identically on Android & Web)
        const bytes = encodeStrokesToPngBytes(
          current,
          360,
          PAD_HEIGHT,
          padWidth,
          PAD_HEIGHT,
        );
        const dataUri = pngBytesToDataUri(bytes);

        if (Platform.OS === "web" && canvasRef.current) {
          const src = canvasRef.current;
          const outCanvas = document.createElement("canvas");
          outCanvas.width = src.width;
          outCanvas.height = src.height;
          const outCtx = outCanvas.getContext("2d");
          if (outCtx) {
            outCtx.fillStyle = "#FFFFFF";
            outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
            outCtx.drawImage(src, 0, 0);
            const blob = await new Promise<Blob | null>((resolve) =>
              outCanvas.toBlob(resolve, "image/png"),
            );
            if (blob) {
              return {
                bytes,
                blob,
                dataUri: outCanvas.toDataURL("image/png"),
              };
            }
          }
        }

        const safeBuffer = new Uint8Array(bytes).buffer;
        const fallbackBlob =
          typeof Blob !== "undefined"
            ? new Blob([safeBuffer], { type: "image/png" })
            : null;
        return { bytes, blob: fallbackBlob, dataUri };
      },
    }),
    [clear, padWidth],
  );

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (evt) => {
          const { locationX, locationY } = evt.nativeEvent;
          const next = [...strokesRef.current, [{ x: locationX, y: locationY }]];
          strokesRef.current = next;
          onChangeStrokes(next);
        },
        onPanResponderMove: (evt) => {
          const { locationX, locationY } = evt.nativeEvent;
          const list = strokesRef.current;
          if (list.length === 0) return;
          const last = list[list.length - 1]!;
          const updatedLast = [...last, { x: locationX, y: locationY }];
          const next = [...list.slice(0, -1), updatedLast];
          strokesRef.current = next;
          onChangeStrokes(next);
        },
        onPanResponderRelease: () => {
          drawingRef.current = false;
        },
      }),
    [onChangeStrokes],
  );

  const handleWebPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    const rect = canvas.getBoundingClientRect();
    const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    drawingRef.current = true;
    const next = [...strokesRef.current, [pt]];
    strokesRef.current = next;
    onChangeStrokes(next);
  };

  const handleWebPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current) return;
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const pt = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    const list = strokesRef.current;
    if (list.length === 0) return;
    const last = list[list.length - 1]!;
    const next = [...list.slice(0, -1), [...last, pt]];
    strokesRef.current = next;
    onChangeStrokes(next);
  };

  const handleWebPointerUp = () => {
    drawingRef.current = false;
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.headerRow}>
        <Text style={[styles.label, hasError && { color: SARAI_COLORS.crimsonBg }]}>
          {label}
        </Text>
        <Pressable onPress={clear} style={styles.clearBtn}>
          <Text style={styles.clearText}>{clearLabel}</Text>
        </Pressable>
      </View>

      <View
        onLayout={(e) => {
          const w = Math.floor(e.nativeEvent.layout.width);
          if (w > 40 && Math.abs(w - padWidth) > 2) {
            setPadWidth(w);
          }
        }}
        style={[
          styles.padBox,
          hasError && {
            borderColor: "#DC2626",
            backgroundColor: "#FEF2F2",
          },
        ]}
      >
        {strokes.length === 0 ? (
          <View pointerEvents="none" style={styles.placeholderWrap}>
            <Text style={styles.placeholderText}>Sign here with finger</Text>
          </View>
        ) : null}
        {Platform.OS === "web" ? (
          <canvas
            ref={canvasRef}
            onPointerDown={handleWebPointerDown}
            onPointerMove={handleWebPointerMove}
            onPointerUp={handleWebPointerUp}
            onPointerCancel={handleWebPointerUp}
            onPointerLeave={handleWebPointerUp}
            style={{
              width: "100%",
              height: `${PAD_HEIGHT}px`,
              touchAction: "none",
              display: "block",
              cursor: "crosshair",
            }}
            aria-label="Guest signature canvas"
          />
        ) : (
          <View {...panResponder.panHandlers} style={styles.nativeCanvas}>
            <Svg width={padWidth} height={PAD_HEIGHT}>
              {strokes.map((stroke, idx) => (
                <Path
                  key={idx}
                  d={strokesToSvgPath(stroke)}
                  stroke="#0F172A"
                  strokeWidth={2.2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  fill="none"
                />
              ))}
            </Svg>
          </View>
        )}
      </View>

      {hasError && errorText ? (
        <Text style={styles.errorText}>{errorText}</Text>
      ) : strokes.length > 0 && hint ? (
        <Text style={styles.hint}>{hint}</Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { marginBottom: 4 },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 8,
  },
  label: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 12,
    color: SARAI_V2_COLORS.inkSecondary,
  },
  clearBtn: {
    backgroundColor: SARAI_V2_COLORS.brandPrimarySoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  clearText: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 11.5,
    color: SARAI_V2_COLORS.brandPrimary,
  },
  padBox: {
    position: "relative",
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.subtle,
    height: PAD_HEIGHT,
    overflow: "hidden",
    borderRadius: 14,
  },
  placeholderWrap: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  placeholderText: {
    fontFamily: "PlusJakartaSans_500Medium",
    fontSize: 13,
    color: SARAI_V2_COLORS.inkMuted,
  },
  nativeCanvas: {
    width: "100%",
    height: PAD_HEIGHT,
  },
  hint: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 11,
    color: SARAI_V2_COLORS.inkMuted,
    marginTop: 5,
  },
  errorText: {
    fontFamily: "PlusJakartaSans_600SemiBold",
    fontSize: 11,
    color: "#DC2626",
    marginTop: 4,
  },
});
