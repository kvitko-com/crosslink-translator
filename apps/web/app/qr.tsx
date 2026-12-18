"use client";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { Copy, Download, Check } from "lucide-react";
export function QR({
  link,
  filename = "crosslink-translator-listen.png",
}: {
  link?: string;
  filename?: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [url, set] = useState(""),
    [copied, copy] = useState(false);
  useEffect(() => {
    const href = link || new URL("/listen", location.origin).href;
    set(href);
    void QRCode.toCanvas(canvas.current, href, {
      width: 720,
      margin: 4,
      errorCorrectionLevel: "M",
      color: { dark: "#092f33" },
    }).then(() => {
      // Keep the downloaded bitmap at full resolution while CSS sizes the preview.
      canvas.current?.style.removeProperty("width");
      canvas.current?.style.removeProperty("height");
    });
  }, [link]);
  return (
    <div className="qr">
      <canvas ref={canvas} aria-label={`QR code for ${url}`} />
      <a href={url} className="address">
        {url}
      </a>
      <div className="actions">
        <button
          className="lightButton"
          type="button"
          onClick={async () => {
            await navigator.clipboard.writeText(url);
            copy(true);
            setTimeout(() => copy(false), 2000);
          }}
        >
          {copied ? <Check /> : <Copy />}
          {copied ? "Copied" : "Copy link"}
        </button>
        <button
          className="lightButton"
          type="button"
          onClick={() => {
            const el = document.createElement("a");
            el.href = canvas.current?.toDataURL() ?? "";
            el.download = filename;
            el.click();
          }}
        >
          <Download />
          Save QR
        </button>
      </div>
      {url.startsWith("http://localhost") && (
        <p>
          This link works on the Mac. In Admin → Listener access, check and update the address for
          phones.
        </p>
      )}
    </div>
  );
}
