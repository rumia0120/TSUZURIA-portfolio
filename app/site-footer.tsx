import Link from "next/link";

export const operator = "Rumia";
export const supportEmail = "support@rumia.dev";

export function SupportMail() {
  return <a href={`mailto:${supportEmail}`}>{supportEmail}</a>;
}

// The links open a new tab so that text being typed in a form or a diary stays where it is.
export function SiteFooter() {
  return (
    <footer className="site-footer">
      <ul>
        <li><Link href="/terms" target="_blank" prefetch={false}>利用規約</Link></li>
        <li><Link href="/privacy" target="_blank" prefetch={false}>プライバシーポリシー</Link></li>
      </ul>
      <p>お問い合わせ：<SupportMail /></p>
      <p>運営：{operator}</p>
    </footer>
  );
}
