import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";

export default function HealthPage() {
  return (
    <main
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "24px",
        backgroundColor: SARAI_COLORS.canvasDark,
        color: SARAI_COLORS.inkOnDark,
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: "420px",
          padding: "24px",
          backgroundColor: SARAI_COLORS.surfaceDark,
          border: `1px solid ${SARAI_COLORS.hairlineDark}`,
          borderRadius: SARAI_RADIUS.none,
        }}
      >
        <p
          className="font-mono-tabular"
          style={{
            fontSize: "10px",
            letterSpacing: "0.16em",
            textTransform: "uppercase",
            color: SARAI_COLORS.inkMutedOnDark,
            marginBottom: "8px",
          }}
        >
          SARAI DESK // FOUNDER ADMIN (127.0.0.1:3001)
        </p>
        <h1
          style={{
            fontSize: "20px",
            fontWeight: 800,
            letterSpacing: "-0.025em",
          }}
        >
          FOUNDATION READY
        </h1>
      </div>
    </main>
  );
}
