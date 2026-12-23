"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from "react";

export interface SignaturePadHandle {
  clear: () => void;
  exportPngBlob: () => Promise<Blob | null>;
}

interface SignaturePadProps {
  onChangeStroke: (hasStroke: boolean) => void;
  label?: string;
  clearLabel?: string;
  hint?: string;
  hasError?: boolean;
  errorText?: string;
}

export const SignaturePad = forwardRef<SignaturePadHandle, SignaturePadProps>(
  function SignaturePad(
    {
      onChangeStroke,
      label = "GUEST SIGNATURE *",
      clearLabel = "CLEAR",
      hint = "Sign inside the box with your finger or mouse.",
      hasError = false,
      errorText,
    },
    ref,
  ) {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const drawingRef = useRef(false);
    const hasStrokeRef = useRef(false);

    const initCanvas = useCallback(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(260, Math.round(rect.width || 320));
      const height = 150;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, width, height);
      ctx.strokeStyle = "#0A0A0A";
      ctx.lineWidth = 2.2;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
    }, []);

    useEffect(() => {
      initCanvas();
    }, [initCanvas]);

    const clear = useCallback(() => {
      hasStrokeRef.current = false;
      onChangeStroke(false);
      initCanvas();
    }, [initCanvas, onChangeStroke]);

    useImperativeHandle(
      ref,
      () => ({
        clear,
        exportPngBlob: async () => {
          const canvas = canvasRef.current;
          if (!canvas || !hasStrokeRef.current) return null;
          return new Promise<Blob | null>((resolve) =>
            canvas.toBlob(resolve, "image/png"),
          );
        },
      }),
      [clear],
    );

    const getPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return { x: 0, y: 0 };
      const rect = canvas.getBoundingClientRect();
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
      e.preventDefault();
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.setPointerCapture(e.pointerId);
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const pt = getPoint(e);
      drawingRef.current = true;
      ctx.beginPath();
      ctx.moveTo(pt.x, pt.y);
      if (!hasStrokeRef.current) {
        hasStrokeRef.current = true;
        onChangeStroke(true);
      }
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (!drawingRef.current) return;
      e.preventDefault();
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const pt = getPoint(e);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
    };

    const handlePointerUp = () => {
      drawingRef.current = false;
    };

    return (
      <div>
        <div className="flex items-center justify-between mb-1.5">
          <label
            className={`font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] ${
              hasError ? "text-[#DC2626]" : "text-[#52525B]"
            }`}
          >
            {label}
          </label>
          <button
            type="button"
            onClick={clear}
            className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#0A0A0A] border border-[#0A0A0A] px-2.5 py-1 hover:bg-[#0A0A0A] hover:text-white transition-colors"
          >
            {clearLabel}
          </button>
        </div>
        <div
          className={`border ${
            hasError
              ? "border-[#DC2626] border-2 bg-[#FEF2F2]"
              : "border-[#0A0A0A] bg-white"
          }`}
        >
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onPointerLeave={handlePointerUp}
            style={{ width: "100%", height: "150px", touchAction: "none", display: "block" }}
            aria-label="Guest signature canvas"
          />
        </div>
        {hasError && errorText ? (
          <p className="text-[11px] font-semibold text-[#DC2626] mt-1">
            {errorText}
          </p>
        ) : (
          <p className="font-mono-tabular text-[10px] text-[#71717A] mt-1">
            {hint}
          </p>
        )}
      </div>
    );
  },
);
