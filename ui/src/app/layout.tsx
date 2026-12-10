import type { Metadata } from "next";
import { Shell } from "@/components/Shell";
import { body, bodyAccents, display, displayAccents, mono, monoAccents } from "./fonts";
import "./globals.css";

const FONTS = [display, displayAccents, body, bodyAccents, mono, monoAccents].map((font) => font.variable).join(" ");

export const metadata: Metadata = {
  title: "SPM Command Center",
  description: "Messages, calls and tasks in one place.",
};

/** Applies the theme kept by the header's button (Shell.tsx, THEME_KEY). Nothing kept: the computer's own setting. */
const THEME_SCRIPT = `try{var t=localStorage.getItem("cc-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The theme chosen with the header's button is put on <html> before the page draws, so it
    // never flashes the other one. React leaves that attribute alone.
    <html lang="en" className={FONTS} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
