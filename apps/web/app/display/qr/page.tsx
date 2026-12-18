"use client";
import { Brand, Loading, Mode, useStatus } from "../../shared";
import { QR } from "../../qr";
export default function Display() {
  const state = useStatus();
  if (!state.data) return <Loading state={state} />;
  return (
    <main className="qrPage">
      <Brand name={state.data.name} />
      <h1>Scan to listen</h1>
      <p>Choose your language and follow along with headphones.</p>
      <QR link={state.data.joinUrl} />
      <Mode v={state.data} />
    </main>
  );
}
