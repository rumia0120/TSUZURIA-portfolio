"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { ConfirmDialog } from "./confirm-dialog";
import type { Member } from "./diary-members";
import { ScreenHeading } from "./screen-heading";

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

function nameError(fields: string) {
  return `${fields}を確認してください。空白や見えない文字だけの名前は使えません。`;
}

function membershipError(code: string | undefined, joining: boolean) {
  if (code === "54000") {
    return "参加できるグループは20個までです。使っていないグループから退出すると、参加や作成ができるようになります。";
  }
  if (!joining) return "グループを作成できませんでした。もう一度お試しください。";

  switch (code) {
    case "P0002": return "この招待リンクは使えません。招待した人に新しいリンクをお願いしてください。";
    case "23514": return "グループが定員に達しています。";
    case "23505": return "このグループにはすでに参加しています。";
    default: return "グループに参加できませんでした。もう一度お試しください。";
  }
}

type MembershipFormProps = {
  client: SupabaseClient;
  user: User;
  onCancel: () => void;
  onJoined?: (groupId: string, groupName: string) => void;
  inviteToken?: string;
};

type MembershipDetails =
  | { kind: "ready"; profile: { display_name: string } | null; inviteGroupName: string | null }
  | { kind: "failed"; message: string; retry: boolean };

export function GroupMembershipForm({ client, user, inviteToken, onCancel, onJoined }: MembershipFormProps) {
  const router = useRouter();
  const [details, setDetails] = useState<MembershipDetails>();
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const requestPending = useRef(false);
  const creationId = useRef<string | null>(null);
  const active = useRef(false);
  const joining = inviteToken !== undefined;
  const unusable = joining && (!tokenPattern.test(inviteToken) || (details?.kind === "failed" && !details.retry));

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
    const emptyFields = [!joining && !groupName && "グループ名", !displayName && "表示名"].filter(Boolean);
    if (emptyFields.length > 0) {
      setError(nameError(emptyFields.join("と")));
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
        // Only the fields on this screen can be wrong. A name that was chosen earlier is not one of them.
        const fields = [!joining && "グループ名", !details.profile && "表示名"].filter(Boolean).join("と");
        setError(error?.code === "22023" && fields ? nameError(fields) : membershipError(error?.code, joining));
        return;
      }

      if (joining) {
        onJoined?.(data, details.inviteGroupName ?? "");
        clearInviteLink();
      }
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
    <section className="membership" aria-labelledby="membership-title">
      {!joining && <button className="back-link" type="button" onClick={onCancel} disabled={pending}>← マイグループ</button>}
      <ScreenHeading id="membership-title" name={joining ? "グループへの招待" : "グループを作る"}>
        {details?.kind === "ready" && details.inviteGroupName ? `「${details.inviteGroupName}」への招待` : undefined}
      </ScreenHeading>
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
            {!joining && (
              <div className="noted-field">
                <label>グループ名<input name="groupName" maxLength={100} required aria-describedby="group-name-note" /></label>
                <p className="muted" id="group-name-note">あとから変えられません。</p>
              </div>
            )}
            {!details.profile && (
              <div className="noted-field">
                <label>表示名<input name="displayName" autoComplete="nickname" maxLength={80} required aria-describedby="display-name-note" /></label>
                <p className="muted" id="display-name-note">ほかのメンバーに見える名前です。あとから変えられます。</p>
              </div>
            )}
            {error && <p className="draft-error" role="alert">{error}</p>}
            <button type="submit" aria-disabled={pending || undefined}>
              {pending ? (joining ? "参加中…" : "作成中…") : (joining ? "参加する" : "作成する")}
            </button>
          </form>
        </>
      )}
      {joining && <button className="back-link" type="button" onClick={onCancel} disabled={pending}>{unusable ? "マイグループへ" : "今は参加しない"}</button>}
    </section>
  );
}

// While the group waits for members, inviting is the next thing to do, so its button gets the strong colour.
type InviteLinkProps = { client: SupabaseClient; groupId: string; waiting: boolean };

export function InviteLink({ client, groupId, waiting }: InviteLinkProps) {
  const Heading = waiting ? "h2" : "h3";
  const [asking, setAsking] = useState(false);
  const [link, setLink] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const requestPending = useRef(false);
  const copyButton = useRef<HTMLButtonElement>(null);

  // The link appears above the button that made it. Without this, another Enter would make a second link.
  useEffect(() => { if (link) copyButton.current?.focus(); }, [link]);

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
            ? "使われていない招待リンクが10本あります。取り消すと、新しく作れます。"
            : "招待リンクを作れませんでした。もう一度お試しください。");
        return;
      }

      const invite = new URL("/", window.location.origin);
      invite.hash = new URLSearchParams({ invite: data }).toString();
      setLink(invite.href);
      setMessage(link ? "新しいリンクになりました。前のリンクも、まだ使えます。" : "招待リンクを作りました。");
    } catch {
      setError("招待リンクを作れませんでした。もう一度お試しください。");
    } finally {
      requestPending.current = false;
      setPending(false);
    }
  }

  async function revokeInvites() {
    try {
      const { data, error } = await client.rpc("revoke_diary_invites", { target_group: groupId });
      if (error || typeof data !== "number") throw error;
      setLink("");
      setError("");
      setMessage(data > 0
        ? `使われていない招待リンクを${data}本取り消しました。`
        : "使われていない招待リンクはありませんでした。");
    } catch {
      return "招待リンクを取り消せませんでした。もう一度お試しください。";
    }
  }

  async function copyInvite() {
    setError("");
    setMessage("");
    try {
      await navigator.clipboard.writeText(link);
      setMessage("コピーしました。友だち1人に送ってください。次の人の分は「別のリンクを作る」で作れます。");
    } catch {
      setError("コピーできませんでした。上の招待リンクを選んで、コピーしてください。");
    }
  }

  return (
    <section className="invite-panel" aria-labelledby="invite-title">
      <Heading id="invite-title">友だちを招待</Heading>
      <p className="muted">1つのリンクで参加できるのは1人です。人数分のリンクを作って、1人ずつ送ってください。リンクは7日間使えます。</p>
      {link && (
        <label className="invite-link">招待リンク
          <input value={link} readOnly onFocus={(event) => event.currentTarget.select()} />
        </label>
      )}
      <div className="draft-actions">
        {link && <button className="write-link" type="button" ref={copyButton} onClick={copyInvite} disabled={pending}>リンクをコピー</button>}
        <button className={`write-link${waiting && !link ? "" : " draft-save"}`} type="button" onClick={issueInvite} aria-disabled={pending || undefined}>
          {link ? "別のリンクを作る" : "招待リンクを作る"}
        </button>
      </div>
      <div role="status">{message && <p className="share-status">{message}</p>}</div>
      {error && <p className="draft-error" role="alert">{error}</p>}
      <button className="back-link danger-link" type="button" onClick={() => setAsking(true)} disabled={pending}>使われていないリンクをすべて取り消す</button>
      {asking && (
        <ConfirmDialog
          danger
          title="招待リンクをすべて取り消しますか？"
          cancelLabel="取り消さない"
          confirmLabel="取り消す"
          pendingLabel="取り消しています…"
          onConfirm={revokeInvites}
          onClose={() => setAsking(false)}
        >
          <p>友だちに送ったリンクも、まだ使われていなければ使えなくなります。元に戻せません。</p>
        </ConfirmDialog>
      )}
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
          danger
          title="グループから退出しますか？"
          confirmLabel="退出する"
          pendingLabel="退出中…"
          onConfirm={leave}
          onClose={() => setAsking(false)}
        >
          <p>「{group.name}」の日記を、自分が書いたものも含めて読めなくなります。</p>
          <p>あなたが共有した日記はグループに表示されなくなります。もう一度参加しても、元には戻りません。</p>
          <p>退出から30日たつと、日記のデータも消えます。すぐに消したい日記は退出する前に消し、残しておきたい日記は書き写してください。</p>
          {memberCount === 3 && <p>残る2人は、新しい人が参加すると続きを回せます。</p>}
          {me.is_manager && memberCount > 1 && <p>招待とメンバーの変更は、残ったメンバーに引き継ぎます。</p>}
        </ConfirmDialog>
      )}
    </div>
  );
}
