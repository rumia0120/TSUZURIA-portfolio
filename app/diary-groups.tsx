"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { ConfirmDialog } from "./confirm-dialog";
import type { Member } from "./diary-members";

const tokenPattern = /^[0-9a-f]{64}$/;
const groupIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function isInviteToken(token: string | null): boolean {
  return token !== null && tokenPattern.test(token);
}

export function readInviteToken() {
  return new URLSearchParams(window.location.hash.slice(1)).get("invite");
}

export function subscribeToInviteLink(callback: () => void) {
  window.addEventListener("hashchange", callback);
  return () => window.removeEventListener("hashchange", callback);
}

export function clearInviteLink() {
  if (readInviteToken() === null) return;
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  window.dispatchEvent(new Event("hashchange"));
}

function membershipError(code: string | undefined, joining: boolean) {
  if (code === "54000") {
    return "参加できるグループは20個までです。使っていないグループから退出すると、参加や作成ができるようになります。";
  }
  if (!joining) {
    return code === "22023"
      ? "グループ名と表示名を確認してください。空白や見えない文字だけの名前は使えません。"
      : "グループを作成できませんでした。もう一度お試しください。";
  }

  switch (code) {
    case "P0002": return "この招待リンクは使えません。招待した人に新しいリンクをお願いしてください。";
    case "23514": return "グループが定員に達しています。";
    case "23505": return "このグループにはすでに参加しています。";
    case "22023": return "表示名を確認してください。空白や見えない文字だけの名前は使えません。";
    default: return "グループに参加できませんでした。もう一度お試しください。";
  }
}

type MembershipFormProps = {
  client: SupabaseClient;
  user: User;
  onCancel: () => void;
  inviteToken?: string;
};

type MembershipDetails =
  | { kind: "ready"; profile: { display_name: string } | null; inviteGroupName: string | null }
  | { kind: "failed"; message: string; retry: boolean };

export function GroupMembershipForm({ client, user, inviteToken, onCancel }: MembershipFormProps) {
  const router = useRouter();
  const [details, setDetails] = useState<MembershipDetails>();
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const requestPending = useRef(false);
  const creationId = useRef<string | null>(null);
  const active = useRef(false);
  const joining = inviteToken !== undefined;

  useEffect(() => {
    let ignore = false;
    active.current = true;

    async function loadDetails() {
      const loadFailure = joining ? "招待の内容を読み込めませんでした。" : "表示名を読み込めませんでした。";
      try {
        const [profile, invite] = await Promise.all([
          client.from("profiles").select("display_name").eq("id", user.id).maybeSingle(),
          joining ? client.rpc("preview_diary_invite", { invite_token: inviteToken }) : null,
        ]);
        if (ignore) return;
        const code = invite?.error?.code;
        if (code === "P0002" || code === "23514" || code === "23505") {
          setDetails({ kind: "failed", message: membershipError(code, true), retry: false });
          return;
        }
        if (profile.error || (invite && (invite.error || typeof invite.data !== "string" || !invite.data))) {
          throw new Error(loadFailure);
        }
        setDetails({ kind: "ready", profile: profile.data, inviteGroupName: invite?.data ?? null });
      } catch {
        if (!ignore) setDetails({ kind: "failed", message: loadFailure, retry: true });
      }
    }
    if (!joining || tokenPattern.test(inviteToken)) void loadDetails();

    return () => {
      ignore = true;
      active.current = false;
    };
  }, [client, user.id, inviteToken, joining, attempt]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestPending.current || details?.kind !== "ready") return;

    const fields = new FormData(event.currentTarget);
    const displayName = details.profile?.display_name ?? String(fields.get("displayName") ?? "").trim();
    const groupName = String(fields.get("groupName") ?? "").trim();
    if (!displayName || (!joining && !groupName)) {
      setError(membershipError("22023", joining));
      return;
    }

    requestPending.current = true;
    setPending(true);
    setError("");
    let navigating = false;
    try {
      const { data, error } = joining
        ? await client.rpc("accept_diary_invite", { invite_token: inviteToken, display_name: displayName })
        : await client.rpc("create_diary_group", {
          group_name: groupName,
          display_name: displayName,
          creation_id: creationId.current ??= crypto.randomUUID(),
        });
      if (!active.current) return;
      if (error || typeof data !== "string" || !groupIdPattern.test(data)) {
        setError(membershipError(error?.code, joining));
        return;
      }

      if (joining) clearInviteLink();
      router.replace(`/?group=${data}`);
      navigating = true;
    } catch {
      if (active.current) setError(membershipError(undefined, joining));
    } finally {
      if (active.current && !navigating) {
        requestPending.current = false;
        setPending(false);
      }
    }
  }

  return (
    <section aria-labelledby="membership-title">
      <h1 id="membership-title">
        {details?.kind === "ready" && details.inviteGroupName
          ? `「${details.inviteGroupName}」への招待`
          : joining ? "グループへの招待" : "グループを作る"}
      </h1>
      {joining && !tokenPattern.test(inviteToken) ? (
        <p role="alert" className="draft-error">{membershipError("P0002", true)}</p>
      ) : details?.kind === "failed" ? (
        <>
          <p role="alert" className="draft-error">{details.message}</p>
          {details.retry && <button className="back-link" type="button" onClick={() => {
            setDetails(undefined);
            setAttempt((value) => value + 1);
          }}>再試行</button>}
        </>
      ) : !details ? (
        <p className="muted" role="status">{joining ? "招待の内容を確認中…" : "読み込み中…"}</p>
      ) : (
        <>
          {joining && details.profile && <p>「{details.profile.display_name}」という名前で参加します。</p>}
          {joining && user.email && <p className="muted">{user.email} でログイン中です。メールアドレスは、ほかのメンバーには見えません。</p>}
          <form className="reader-login group-form" onSubmit={submit}>
            {!joining && <label>グループ名<input name="groupName" maxLength={100} required /></label>}
            {!details.profile && (
              <div className="noted-field">
                <label>表示名<input name="displayName" autoComplete="nickname" maxLength={80} required aria-describedby="display-name-note" /></label>
                <p className="muted" id="display-name-note">ほかのメンバーに見える名前です。あとから変えられます。</p>
              </div>
            )}
            {error && <p className="draft-error" role="alert">{error}</p>}
            <button type="submit" disabled={pending}>
              {pending ? (joining ? "参加中…" : "作成中…") : (joining ? "参加する" : "作成する")}
            </button>
          </form>
        </>
      )}
      <button className="back-link" type="button" onClick={onCancel} disabled={pending}>
        {joining ? "招待を閉じる" : "← マイグループ"}
      </button>
    </section>
  );
}

type InviteLinkProps = { client: SupabaseClient; groupId: string; headingLevel?: 2 | 3 };

export function InviteLink({ client, groupId, headingLevel = 2 }: InviteLinkProps) {
  const Heading = headingLevel === 3 ? "h3" : "h2";
  const [link, setLink] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const requestPending = useRef(false);

  async function issueInvite() {
    if (requestPending.current) return;
    requestPending.current = true;
    setPending(true);
    setError("");
    setMessage("");
    try {
      const { data, error } = await client.rpc("create_diary_invite", { target_group: groupId });
      if (error || typeof data !== "string" || !tokenPattern.test(data)) {
        setError(error?.code === "23514"
          ? "グループが定員に達しています。"
          : error?.code === "54000"
            ? "使われていない招待リンクが10本あります。取り消すと、新しく発行できます。"
            : "招待リンクを発行できませんでした。");
        return;
      }

      const invite = new URL("/", window.location.origin);
      invite.hash = new URLSearchParams({ invite: data }).toString();
      setLink(invite.href);
    } catch {
      setError("招待リンクを発行できませんでした。");
    } finally {
      requestPending.current = false;
      setPending(false);
    }
  }

  async function revokeInvites() {
    if (requestPending.current) return;
    requestPending.current = true;
    setPending(true);
    setError("");
    setMessage("");
    try {
      const { data, error } = await client.rpc("revoke_diary_invites", { target_group: groupId });
      if (error || typeof data !== "number") throw error;
      setLink("");
      setMessage(data > 0
        ? `使われていない招待リンクを${data}本取り消しました。`
        : "使われていない招待リンクはありませんでした。");
    } catch {
      setError("招待リンクを取り消せませんでした。もう一度お試しください。");
    } finally {
      requestPending.current = false;
      setPending(false);
    }
  }

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(link);
      setMessage("招待リンクをコピーしました。");
    } catch {
      setMessage("招待リンクを選択して手動でコピーしてください。");
    }
  }

  return (
    <section className="invite-panel" aria-labelledby="invite-title">
      <Heading id="invite-title">友だちを招待</Heading>
      <p className="muted">発行から7日間、1人だけが使えます。参加してほしい友だち本人に送ってください。</p>
      {link && (
        <label className="invite-link">招待リンク
          <input value={link} readOnly onFocus={(event) => event.currentTarget.select()} />
        </label>
      )}
      <div className="draft-actions">
        <button className="write-link draft-save" type="button" onClick={issueInvite} disabled={pending}>
          {pending ? "発行中…" : link ? "別のリンクを発行" : "招待リンクを発行"}
        </button>
        {link && <button className="write-link" type="button" onClick={copyInvite} disabled={pending}>リンクをコピー</button>}
      </div>
      <button className="back-link" type="button" onClick={revokeInvites} disabled={pending}>使われていないリンクをすべて取り消す</button>
      {message && <p className="muted" role="status">{message}</p>}
      {error && <p className="draft-error" role="alert">{error}</p>}
    </section>
  );
}

type LeaveGroupProps = {
  client: SupabaseClient;
  group: { id: string; name: string };
  me: Member;
  memberCount: number;
  onLeft: () => void;
};

export function LeaveGroup({ client, group, me, memberCount, onLeft }: LeaveGroupProps) {
  const [asking, setAsking] = useState(false);

  async function leave() {
    try {
      const { error } = await client.rpc("leave_diary_group", {
        target_group: group.id,
        expected_membership: me.id,
      });
      if (error) throw error;
    } catch {
      return "退出できませんでした。もう一度お試しください。";
    }
    onLeft();
  }

  return (
    <div className="leave-group">
      <button className="back-link danger-link" type="button" onClick={() => setAsking(true)}>グループから退出</button>
      {asking && (
        <ConfirmDialog
          title="グループから退出しますか？"
          confirmLabel="退出する"
          pendingLabel="退出中…"
          onConfirm={leave}
          onClose={() => setAsking(false)}
        >
          <p>「{group.name}」の日記を、自分が書いたものも含めて読めなくなります。</p>
          <p>あなたが共有した日記はグループに表示されなくなります。もう一度参加しても、元には戻りません。</p>
          <p>退出から30日たつと、日記のデータも消えます。すぐに消したい日記は退出する前に消し、残しておきたい日記は書き写してください。</p>
          {memberCount === 3 && <p>残りが2人になるので、新しい人が参加するまで日記を渡せなくなります。</p>}
          {me.is_manager && memberCount > 1 && <p>招待とメンバーの変更は、残ったメンバーに引き継ぎます。</p>}
        </ConfirmDialog>
      )}
    </div>
  );
}
