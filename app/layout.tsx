import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "./globals.css";

const description = "友だち3〜5人で、一冊の日記を順番に書くアプリです。";

export const metadata: Metadata = {
  title: "TSUZURIA",
  description,
  // The name under the icon on a home screen, because each screen has a title of its own. It still opens in the browser, where the login is.
  applicationName: "TSUZURIA",
  appleWebApp: { capable: false, title: "TSUZURIA" },
  // What a chat app shows for an invite link. It is the same for every group.
  openGraph: { type: "website", locale: "ja_JP", siteName: "TSUZURIA", title: "TSUZURIA｜友だちと回す交換日記", description },
};

// The page background, so that the browser's own bar on a phone matches it.
export const viewport: Viewport = { themeColor: "#f7f5ee" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ja">
      <body>{children}</body>
    </html>
  );
}
