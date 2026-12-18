import type { ReactNode } from "react";
import "@fontsource-variable/inter";
import "@fontsource-variable/manrope";
import "./styles.css";
export const metadata = {
  title: "Crosslink Translator",
  description: "Listen to live service translations and follow along with captions.",
};
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="sitePage">
          <div>{children}</div>
          <footer className="siteFooter">
            <span>© 2026 Crosslink Community Church</span>
            <span>v{process.env.NEXT_PUBLIC_CROSSLINK_VERSION}</span>
          </footer>
        </div>
      </body>
    </html>
  );
}
