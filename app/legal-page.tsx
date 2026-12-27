import Link from "next/link";
import type { ReactNode } from "react";

// Set this to the day the texts are published, such as "2027年1月10日". Until then the pages say that they are drafts.
const effectiveDate: string | null = null;

type LegalPageProps = { title: string; other: { href: string; title: string }; children: ReactNode };

export function LegalPage({ title, other, children }: LegalPageProps) {
  return (
    <div className="preview-shell">
      <header className="app-header"><Link className="brand" href="/">Tsuzuria</Link></header>
      <main className="app-content legal-page">
        <h1>{title}</h1>
        {effectiveDate
          ? <p className="muted">施行日：{effectiveDate}</p>
          : <p className="login-notice">これは案です。内容はまだ確定していません。</p>}
        {children}
        <p className="legal-links"><Link className="back-link" href={other.href}>{other.title}を読む</Link><Link className="back-link" href="/">TSUZURIA を開く</Link></p>
      </main>
    </div>
  );
}
