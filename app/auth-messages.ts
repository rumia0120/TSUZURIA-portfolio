import { isAuthRetryableFetchError, isAuthSessionMissingError } from "@supabase/supabase-js";
import type { AuthError } from "@supabase/supabase-js";

export const passwordMinimum = 8;

const messages: Record<string, string> = {
  invalid_credentials: "メールアドレスかパスワードが違います。はじめての方は「新規登録」から始めてください。",
  email_not_confirmed: "メールアドレスの確認が終わっていません。届いたメールのリンクを開いてください。見当たらないときは、下の「確認メールを送り直す」を押してください。",
  email_address_invalid: "このメールアドレスは使えません。入力を確かめてください。",
  weak_password: `パスワードは${passwordMinimum}文字以上の、推測されにくいものにしてください。`,
  same_password: "今までと違うパスワードにしてください。",
  over_request_rate_limit: "短い時間に何度も操作されました。少し待ってからお試しください。",
  signup_disabled: "現在、新規登録を受け付けていません。",
};

export function authErrorMessage(error: AuthError, fallback: string): string {
  // Status 0 means that no response arrived. A failing server gets the fallback.
  if (isAuthRetryableFetchError(error) && !error.status) return "通信できませんでした。電波のよい場所で、もう一度お試しください。";
  if (isAuthSessionMissingError(error)) return "リンクの期限が切れました。もう一度、再設定のメールを受け取ってください。";
  return messages[error.code ?? ""] ?? fallback;
}
