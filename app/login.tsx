import type { SupabaseClient } from "@supabase/supabase-js";
import Link from "next/link";
import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { authErrorMessage, passwordMinimum } from "./auth-messages";
import { clearInviteLink, isInviteToken } from "./diary-groups";
import { SiteFooter } from "./site-footer";

const screens = {
  login: { title: "ログイン", action: "ログイン", pending: "ログイン中…", failure: "ログインできませんでした。少し待ってからお試しください。" },
  register: { title: "新規登録", action: "アカウントを作る", pending: "作成中…", failure: "アカウントを作成できませんでした。少し待ってからお試しください。" },
  reset: { title: "パスワードの再設定", action: "再設定のメールを送る", pending: "送信中…", failure: "メールを送れませんでした。少し待ってからお試しください。" },
  resend: { title: "確認メールの送り直し", action: "確認メールを送る", pending: "送信中…", failure: "メールを送れませんでした。少し待ってからお試しください。" },
} as const;
type Screen = keyof typeof screens;

// Supabase gives these answers only for some addresses, such as registered ones. Showing them would tell
// a stranger who uses the app, so those addresses get the same guide as any other.
const hiddenCodes = ["user_already_exists", "email_exists", "over_email_send_rate_limit"];

type LoginProps = { client: SupabaseClient; inviteToken: string | null; notice: string };

export function Login({ client, inviteToken, notice }: LoginProps) {
  const invited = isInviteToken(inviteToken);
  const heading = useRef<HTMLHeadingElement>(null);
  const movedScreen = useRef(false);
  const [screen, setScreen] = useState<Screen>("login");
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const { title, action, pending: pendingAction, failure } = screens[screen];

  useEffect(() => {
    if (movedScreen.current) heading.current?.focus();
  }, [screen]);

  function show(next: Screen) {
    movedScreen.current = true;
    setScreen(next);
    setError("");
    setSent(false);
  }

  function request(password: string) {
    const address = email.trim();
    const returnTo = `${window.location.origin}/`;
    switch (screen) {
      case "login": return client.auth.signInWithPassword({ email: address, password });
      case "register": return client.auth.signUp({ email: address, password, options: { emailRedirectTo: returnTo } });
      case "reset": return client.auth.resetPasswordForEmail(address, { redirectTo: returnTo });
      case "resend": return client.auth.resend({ type: "signup", email: address, options: { emailRedirectTo: returnTo } });
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get("password") ?? "");
    setPending(true);
    setError("");
    setSent(false);
    try {
      const { error } = await request(password);
      if (error && !hiddenCodes.includes(error.code ?? "")) setError(authErrorMessage(error, failure));
      else if (screen !== "login") setSent(true);
    } catch {
      setError(failure);
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="preview-shell welcome">
      <section className="login-panel" aria-labelledby="login-title">
        <div className="brand">Tsuzuria</div>
        <h1 id="login-title" ref={heading} tabIndex={-1}>{title}</h1>
        {notice && <p className="login-notice" role="status">{notice}</p>}
        {invited && screen === "login" && <p className="muted">グループに参加するためにログインしてください。はじめての方は「新規登録」へ進んでください。</p>}
        {screen === "reset" && <p className="muted">登録したメールアドレスに、新しいパスワードを決めるためのリンクを送ります。</p>}
        {screen === "resend" && <p className="muted">登録のときに入力したメールアドレスに、確認メールをもう一度送ります。</p>}
        <form className="reader-login" onSubmit={submit}>
          <label>
            メールアドレス
            <input name="email" type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
          {screen === "login" && (
            <label>パスワード<input key="current-password" name="password" type="password" autoComplete="current-password" required /></label>
          )}
          {screen === "register" && <NewPasswordField label="パスワード" />}
          {screen === "register" && (
            <div className="noted-field">
              <label className="confirm-check">
                <input name="agreement" type="checkbox" required aria-describedby="agreement-note" />
                <span>
                  <Link href="/terms" target="_blank" prefetch={false}>利用規約</Link>と<Link href="/privacy" target="_blank" prefetch={false}>プライバシーポリシー</Link>（国外の会社に情報を預けることを含みます）に同意します
                </span>
              </label>
              <p className="muted" id="agreement-note">13歳以上の方が使えます。18歳未満の方は、保護者の同意を得てから登録してください。日記などの情報は、シンガポールや米国の会社のサービスに預けます。登録の前に、預ける会社と国を確かめてください。</p>
              <Link className="back-link" href="/privacy#overseas" target="_blank" prefetch={false}>預ける会社と国を見る</Link>
            </div>
          )}
          {error && <p className="draft-error" role="alert">{error}</p>}
          {sent && (
            <div className="login-notice" role="status">
              {screen === "register" && <p>確認メールが届いたら、リンクを開いて登録を完了してください。すでにアカウントをお持ちの場合は、そのままログインできます。</p>}
              {screen === "register" && invited && <p><strong>登録が終わったら、友だちから届いた招待リンクをもう一度開いてください。</strong>グループに参加できます。</p>}
              {screen === "reset" && <p>入力したアドレスに登録があれば、再設定のメールが届きます。メールのリンクを開いて、新しいパスワードを決めてください。</p>}
              {screen === "resend" && <p>登録の確認が終わっていないアドレスなら、確認メールがもう一度届きます。</p>}
              <p>数分たっても届かないときは、迷惑メールのフォルダを確かめ、時間をおいてもう一度お試しください。</p>
            </div>
          )}
          <button type="submit" disabled={pending}>{pending ? pendingAction : action}</button>
        </form>
        <div className="login-links">
          {screen === "login"
            ? <button className="back-link" type="button" disabled={pending} onClick={() => show("register")}>新規登録</button>
            : <button className="back-link" type="button" disabled={pending} onClick={() => show("login")}>ログインへ戻る</button>}
          {screen === "login" && <button className="back-link" type="button" disabled={pending} onClick={() => show("reset")}>パスワードを忘れた方</button>}
          {(screen === "login" || screen === "register") && <button className="back-link" type="button" disabled={pending} onClick={() => show("resend")}>確認メールを送り直す</button>}
          {invited && <button className="back-link" type="button" disabled={pending} onClick={clearInviteLink}>招待を閉じる</button>}
        </div>
        {inviteToken !== null && !invited && (
          <div className="invite-panel">
            <p role="alert">この招待リンクは使えません。招待した人に新しいリンクをお願いしてください。</p>
            <button className="back-link" type="button" onClick={clearInviteLink}>招待を閉じる</button>
          </div>
        )}
      </section>
      <SiteFooter />
    </main>
  );
}

function NewPasswordField({ label }: { label: string }) {
  return (
    <div className="noted-field">
      <label>{label}<input name="password" type="password" autoComplete="new-password" minLength={passwordMinimum} required aria-describedby="password-note" /></label>
      <p className="muted" id="password-note">{passwordMinimum}文字以上</p>
    </div>
  );
}

type NewPasswordProps = { client: SupabaseClient; email: string | undefined; onChanged: () => void; onSkip: () => void };

// Shown after a reset link has signed the reader in.
export function NewPassword({ client, email, onChanged, onSkip }: NewPasswordProps) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get("password"));
    const failure = "パスワードを変更できませんでした。もう一度お試しください。";
    setPending(true);
    setError("");
    try {
      const { error } = await client.auth.updateUser({ password });
      if (!error) return onChanged();
      setError(authErrorMessage(error, failure));
    } catch {
      setError(failure);
    }
    setPending(false);
  }

  return (
    <section aria-labelledby="new-password-title">
      <h1 id="new-password-title">新しいパスワードを決める</h1>
      <form className="reader-login group-form" onSubmit={submit}>
        <label>メールアドレス<input type="email" name="email" autoComplete="username" value={email ?? ""} readOnly /></label>
        <NewPasswordField label="新しいパスワード" />
        {error && <p className="draft-error" role="alert">{error}</p>}
        <button type="submit" disabled={pending}>{pending ? "変更中…" : "パスワードを変更する"}</button>
      </form>
      <button className="back-link" type="button" disabled={pending} onClick={onSkip}>変更せずに日記を開く</button>
    </section>
  );
}
