import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { FormEvent } from "react";
import { useRef, useState } from "react";
import { ConfirmDialog } from "./confirm-dialog";
import { turnEmailEnabled } from "./diary-client";
import { TurnEmailPreference } from "./turn-email-preference";

type AccountSettingsProps = {
  client: SupabaseClient;
  user: User;
  displayName: string | null;
  onDeleted: () => Promise<void>;
};

export function AccountSettings({ client, user, displayName, onDeleted }: AccountSettingsProps) {
  return (
    <section className="account-settings" aria-labelledby="account-title">
      <h2 className="section-heading" id="account-title">アカウント</h2>
      <div className="settings-card">
        <DisplayNameForm client={client} displayName={displayName} />
        <div>
          <h3>メールアドレス</h3>
          <p className="account-email">{user.email}</p>
          <p className="muted">ほかのメンバーには見えません。</p>
        </div>
        {!turnEmailEnabled && (
          <div>
            <h3>メール通知</h3>
            <p className="muted">メール通知は準備中です。番が来たかどうかは、アプリを開いて確かめてください。</p>
          </div>
        )}
      </div>
      {turnEmailEnabled && (
        <TurnEmailPreference client={client} hasVerifiedEmail={Boolean(user.email && user.email_confirmed_at)} />
      )}
      <DeleteAccount client={client} onDeleted={onDeleted} />
    </section>
  );
}

function DisplayNameForm({ client, displayName }: { client: SupabaseClient; displayName: string | null }) {
  const [savedName, setSavedName] = useState(displayName);
  const [name, setName] = useState(displayName ?? "");
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState("");
  const requestPending = useRef(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestPending.current) return;
    requestPending.current = true;
    setStatus("saving");
    setError("");
    try {
      const { data, error } = await client.rpc("update_display_name", { new_name: name });
      if (error?.code === "22023") {
        setError("この表示名は使えません。空白や見えない文字だけの名前は避けて、80文字以内で入力してください。");
        setStatus("idle");
      } else if (error || typeof data !== "string") {
        throw error;
      } else {
        setSavedName(data);
        setName(data);
        setStatus("saved");
      }
    } catch {
      setError("表示名を変更できませんでした。もう一度お試しください。");
      setStatus("idle");
    } finally {
      requestPending.current = false;
    }
  }

  if (savedName === null) {
    return (
      <div>
        <h3>表示名</h3>
        <p className="muted">グループを作るときか、参加するときに決めます。</p>
      </div>
    );
  }
  return (
    <form onSubmit={save}>
      <h3><label htmlFor="display-name">表示名</label></h3>
      <div className="display-name-fields">
        <input
          id="display-name"
          value={name}
          maxLength={80}
          autoComplete="nickname"
          aria-describedby="display-name-note"
          readOnly={status === "saving"}
          onChange={(event) => {
            setName(event.target.value);
            setStatus("idle");
            setError("");
          }}
        />
        <button className="write-link draft-save" type="submit" disabled={!name.trim() || name === savedName} aria-disabled={status === "saving" || undefined}>
          {status === "saving" ? "変更中…" : "変更する"}
        </button>
      </div>
      <p className="muted" id="display-name-note">ほかのメンバーに見える名前です。参加中のすべてのグループで変わります。</p>
      <p className="draft-state" role="status">{status === "saved" && `表示名を「${savedName}」に変更しました。`}</p>
      {error && <p className="draft-error" role="alert">{error}</p>}
    </form>
  );
}

function DeleteAccount({ client, onDeleted }: Pick<AccountSettingsProps, "client" | "onDeleted">) {
  const [asking, setAsking] = useState(false);
  const [understood, setUnderstood] = useState(false);

  async function deleteAccount() {
    try {
      const { error } = await client.rpc("delete_diary_account");
      if (error) throw error;
    } catch {
      return "退会できませんでした。もう一度お試しください。";
    }
    await onDeleted();
  }

  return (
    <div className="delete-account">
      <button className="back-link danger-link" type="button" onClick={() => {
        setUnderstood(false);
        setAsking(true);
      }}>退会する</button>
      {asking && (
        <ConfirmDialog
          danger
          title="退会しますか？"
          confirmLabel="退会する"
          pendingLabel="退会しています…"
          confirmDisabled={!understood}
          onConfirm={deleteAccount}
          onClose={() => setAsking(false)}
        >
          <p>次のものがすべて消えます。元に戻すことはできません。</p>
          <ul>
            <li>あなたが書いた日記と下書き（退出したグループに残っているものも含みます）</li>
            <li>あなたが付けたリアクション</li>
            <li>表示名、メールアドレス、パスワード</li>
          </ul>
          <p>参加中のグループからは抜け、番はほかのメンバーに移ります。残しておきたい日記は、先に書き写してください。</p>
          <label className="confirm-check">
            <input type="checkbox" checked={understood} onChange={(event) => setUnderstood(event.target.checked)} />
            日記が消えて、元に戻せないことを確認しました
          </label>
        </ConfirmDialog>
      )}
    </div>
  );
}
