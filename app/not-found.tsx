import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter } from "./site-footer";

export const metadata: Metadata = { title: "ページが見つかりません | TSUZURIA" };

export default function NotFound() {
  return (
    <div className="preview-shell">
      <header className="app-header"><Link className="brand" href="/">Tsuzuria</Link></header>
      <main className="app-content screen-message">
        <h1>ページが見つかりません</h1>
        <p>アドレスが途中で切れているのかもしれません。友だちから届いたリンクなら、もう一度そのまま開いてください。</p>
        <Link className="write-link" href="/">TSUZURIA を開く</Link>
      </main>
      <SiteFooter />
    </div>
  );
}
