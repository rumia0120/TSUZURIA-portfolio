import Link from "next/link";
import type { ReactNode } from "react";

// The day the terms and the privacy policy take effect. Change it when their text changes.
const effectiveDate = "2027年2月1日";

type LegalPageProps = { title: string; other: { href: string; title: string }; children: ReactNode };

export function LegalPage({ title, other, children }: LegalPageProps) {
  return (
    <div className="preview-shell">
      <header className="app-header"><Link className="brand" href="/">Tsuzuria</Link></header>
      <main className="app-content legal-page">
        <h1>{title}</h1>
        <p className="muted">施行日：{effectiveDate}</p>
        {children}
        <p className="legal-links"><Link className="back-link" href={other.href}>{other.title}を読む</Link><Link className="back-link" href="/">TSUZURIA を開く</Link></p>
      </main>
    </div>
  );
}
