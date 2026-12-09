export default function Accueil() {
  return (
    <main
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        background: "#6A2CF5",
        color: "#FFFFFF",
        textAlign: "center",
        padding: 24,
      }}
    >
      <div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/yamba-logo-blanc.svg" alt="Yamba" width={220} />
        <p style={{ marginTop: 24, fontSize: 18 }}>Livraison à la demande à Brazzaville.</p>
      </div>
    </main>
  );
}
