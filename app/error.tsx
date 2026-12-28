"use client";

import { ScreenHeading } from "./screen-heading";
import { SiteFooter } from "./site-footer";

// Shown when a screen breaks. Without it the framework shows a message in English.
export default function ErrorScreen({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="preview-shell">
      <header className="app-header"><span className="brand">Tsuzuria</span></header>
      <main className="app-content screen-message">
        <ScreenHeading name="画面を表示できませんでした" />
        <p role="alert">もう一度お試しください。何度も出るときは、下のお問い合わせ先へお知らせください。</p>
        <button className="write-link" type="button" onClick={() => retry()}>再試行</button>
      </main>
      <SiteFooter />
    </div>
  );
}
