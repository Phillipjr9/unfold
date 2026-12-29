import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Analytics } from "@vercel/analytics/next";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "DocUnfold — the PDF editor that edits back",
    template: "%s · DocUnfold",
  },
  description:
    "DocUnfold turns PDFs and pictures into living documents. Edit any paragraph in place in its own font, direct changes in plain English, and export to PDF, JPG, PNG, Word, Markdown, or text.",
  applicationName: "DocUnfold",
  keywords: [
    "PDF editor",
    "PDF converter",
    "AI PDF editor",
    "PDF to Word",
    "PDF to Markdown",
    "edit PDF text",
  ],
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#f4efe5",
};

const GOOGLE_FONTS_URL =
  "https://fonts.googleapis.com/css2?family=Archivo:wght@400;600;700&family=Bebas+Neue&family=Caveat:wght@500;700&family=Cinzel:wght@500;700&family=Comfortaa:wght@500;700&family=Cormorant+Garamond:ital,wght@0,500;0,700;1,500&family=DM+Sans:opsz,wght@9..40,400;9..40,600&family=Fira+Code:wght@400;600&family=Great+Vibes&family=IBM+Plex+Mono:wght@400;600&family=IBM+Plex+Sans:wght@400;600&family=IBM+Plex+Serif:wght@400;600&family=Inter:wght@400;600;700&family=JetBrains+Mono:wght@400;600&family=Lato:wght@400;700&family=Lora:ital,wght@0,400;0,600;1,400&family=Manrope:wght@400;600;700&family=Merriweather:ital,wght@0,400;0,700;1,400&family=Montserrat:wght@400;600;700&family=Noto+Sans:wght@400;600&family=Noto+Serif:ital,wght@0,400;0,600;1,400&family=Open+Sans:wght@400;600;700&family=Oswald:wght@400;600&family=Pacifico&family=Playfair+Display:ital,wght@0,500;0,700;1,500&family=Poppins:wght@400;600;700&family=Raleway:wght@400;600;700&family=Roboto+Mono:wght@400;600&family=Roboto:wght@400;500;700&family=Source+Code+Pro:wght@400;600&family=Source+Sans+3:wght@400;600;700&family=Source+Serif+4:ital,opsz,wght@0,8..60,400;0,8..60,600;1,8..60,400&family=Space+Mono:wght@400;700&family=Special+Elite&family=Courier+Prime:wght@400;700&family=Cutive+Mono&family=Work+Sans:wght@400;600;700&display=swap";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link rel="stylesheet" href={GOOGLE_FONTS_URL} />
      </head>
      <body className="min-h-screen bg-paper font-sans text-ink antialiased">
        {children}
        <Analytics />
      </body>
    </html>
  );
}
