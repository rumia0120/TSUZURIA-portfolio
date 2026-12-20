"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { supabase } from "./diary-client";
import { clearInviteLink, GroupMembershipForm, InviteLink, isInviteToken, LeaveGroup, readInviteToken, subscribeToInviteLink } from "./diary-groups";
import { DiaryReactions } from "./diary-reactions";
import { Avatar, PencilIcon, PeopleIcon } from "./diary-ui";
import { TurnEmailPreference } from "./turn-email-preference";

type Selection = { groupId?: string; entryId?: string; writing?: boolean };
type Turn = { writer_name: string | null; is_my_turn: boolean };
type Group = { id: string; name: string; created_by: string | null };
type GroupCard = Pick<Group, "id" | "name"> & Turn;
type Entry = { id: string; body: string; shared_at: string; author_name: string };
type Draft = Pick<Entry, "id" | "body">;
type View =
  | { kind: "groups"; groups: GroupCard[] }
  | { kind: "entries"; group: Group; entries: Entry[]; turn: Turn; membershipId: string }
  | { kind: "write"; group: Group; draft: Draft | null }
  | { kind: "entry"; group: Group; entry: Entry }
  | { kind: "missing" };

const date = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "long",
  timeZone: "Asia/Tokyo",
});
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function turnLabel(turn: Turn): string {
  if (turn.is_my_turn) return "あなたの番です";
  if (turn.writer_name) return `${turn.writer_name}さんの番です`;
  return "メンバーの参加を待っています";
}

// The three states the list screens draw: my turn, someone else's turn, or waiting for members.
type TurnState = "mine" | "other" | "waiting";

function turnState(turn: Turn): TurnState {
  if (turn.is_my_turn) return "mine";
  return turn.writer_name ? "other" : "waiting";
}

const turnNote: Record<TurnState, string> = {
  mine: "書けるときに日記を書いて、次の人へ渡せます。",
  other: "日記が共有されると、下の一覧に届きます。",
  waiting: "3人そろうと日記を回せます。",
};

async function loadView(client: SupabaseClient, { groupId, entryId, writing }: Selection): Promise<View> {
  if (!groupId) {
    const { data, error } = await client.rpc("read_my_diary_groups").order("name");
    if (error) throw error;
    return { kind: "groups", groups: data };
  }
  if (!uuid.test(groupId) || (entryId && !uuid.test(entryId))) return { kind: "missing" };

  const group = await client.from("diary_groups").select("id, name, created_by").eq("id", groupId).maybeSingle();
  if (group.error) throw group.error;
  if (!group.data) return { kind: "missing" };

  const turn = entryId ? null : await client.rpc("read_diary_turn", { target_group: groupId }).maybeSingle<Turn>();
  if (turn?.error) throw turn.error;
  if (!entryId && !turn?.data) return { kind: "missing" };
  if (writing) {
    if (!turn?.data?.is_my_turn) return { kind: "missing" };
    // RLS limits draft reads to the signed-in author.
    const { data, error } = await client.from("diary_entries").select("id, body")
      .eq("group_id", groupId).is("shared_at", null).maybeSingle();
    if (error) throw error;
    return { kind: "write", group: group.data, draft: data };
  }

  const shared = client.rpc("read_shared_diary_entries", {
    target_group: groupId,
    ...(entryId ? { target_entry: entryId } : {}),
  });
  if (entryId) {
    const { data, error } = await shared.maybeSingle<Entry>();
    if (error) throw error;
    return data ? { kind: "entry", group: group.data, entry: data } : { kind: "missing" };
  }
  const [entries, membership] = await Promise.all([
    shared.order("shared_at", { ascending: false }),
    client.from("group_members").select("id").eq("group_id", groupId).is("left_at", null).maybeSingle(),
  ]);
  if (entries.error) throw entries.error;
  if (membership.error) throw membership.error;
  if (!turn?.data || !membership.data) return { kind: "missing" };
  return { kind: "entries", group: group.data, entries: entries.data, turn: turn.data, membershipId: membership.data.id };
}

function Login({ client, inviteToken }: { client: SupabaseClient; inviteToken: string | null }) {
  const invited = isInviteToken(inviteToken);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [showRegistrationGuide, setShowRegistrationGuide] = useState(false);
  const [registering, setRegistering] = useState(false);

  async function submitCredentials(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError("");
    setShowRegistrationGuide(false);
    try {
      const credentials = {
        email: String(form.get("email")).trim(),
        password: String(form.get("password")),
      };
      if (registering) {
        const { data, error } = await client.auth.signUp({
          ...credentials,
          options: { emailRedirectTo: `${window.location.origin}/` },
        });
        const alreadyRegistered = error?.code === "user_already_exists" || error?.code === "email_exists";
        if (error && !alreadyRegistered) {
          setError("アカウントを作成できませんでした。入力内容を確認してください。");
        } else if (!data?.session) {
          setShowRegistrationGuide(true);
        }
      } else {
        const { error } = await client.auth.signInWithPassword(credentials);
        if (error) setError("ログインできませんでした。入力内容を確認してください。");
      }
    } catch {
      setError("接続できませんでした。少し待ってからお試しください。");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="preview-shell welcome">
      <section className="login-panel" aria-labelledby="login-title">
        <div className="brand">Tsuzuria</div>
        <h1 id="login-title">{registering ? "新規登録" : "ログイン"}</h1>
        {invited && !registering && <p className="muted">グループに参加するためにログインしてください。</p>}
        <form className="reader-login" onSubmit={submitCredentials}>
          <label>メールアドレス<input name="email" type="email" autoComplete="username" required /></label>
          <label>パスワード<input key={registering ? "new-password" : "current-password"} name="password" type="password" autoComplete={registering ? "new-password" : "current-password"} required /></label>
          {error && <p role="alert">{error}</p>}
          {showRegistrationGuide && (
            <div role="status">
              <p>確認メールが届いたら、リンクを開いて登録を完了してください。</p>
              <p>すでにアカウントをお持ちの場合は、そのままログインできます。</p>
              {invited && <p>メール確認後は、元の招待リンクからグループに参加できます。</p>}
            </div>
          )}
          <button type="submit" disabled={pending}>
            {registering ? (pending ? "作成中…" : "アカウントを作る") : (pending ? "ログイン中…" : "ログイン")}
          </button>
        </form>
        <div className="draft-actions">
          <button className="back-link" type="button" disabled={pending} onClick={() => {
            setRegistering((previous) => !previous);
            setError("");
            setShowRegistrationGuide(false);
          }}>{registering ? (showRegistrationGuide ? "ログインへ" : "ログインに戻る") : "新規登録"}</button>
          {invited && (
            <button className="back-link" type="button" disabled={pending} onClick={clearInviteLink}>招待を閉じる</button>
          )}
        </div>
        {inviteToken !== null && !invited && (
          <div className="invite-panel">
            <p role="alert">この招待リンクは使えません。招待した人に新しいリンクをお願いしてください。</p>
            <button className="back-link" type="button" onClick={clearInviteLink}>招待を閉じる</button>
          </div>
        )}
      </section>
    </main>
  );
}

type DiaryDraftProps = {
  client: SupabaseClient;
  group: Group;
  draft: Draft | null;
  onShared: (entryId: string) => void;
};

function DiaryDraft({ client, group, draft, onShared }: DiaryDraftProps) {
  const router = useRouter();
  const groupLink = `/?group=${group.id}`;
  const [body, setBody] = useState(draft?.body ?? "");
  const [savedDraft, setSavedDraft] = useState(draft);
  const [status, setStatus] = useState<"idle" | "saving" | "publishing">("idle");
  const [errorMessage, setErrorMessage] = useState("");
  const requestPending = useRef(false);
  const editorActive = useRef(false);
  const busy = status === "saving" || status === "publishing";
  const hasUnsavedChanges = body !== (savedDraft?.body ?? "");
  const canPublish = Boolean(savedDraft && savedDraft.body === body && body.trim());
  const saveFailure = "下書きを保存できませんでした。もう一度お試しください。";

  useEffect(() => {
    editorActive.current = true;
    return () => { editorActive.current = false; };
  }, []);

  async function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestPending.current || !body.trim() || !hasUnsavedChanges) return;

    requestPending.current = true;
    setStatus("saving");
    setErrorMessage("");
    try {
      const { data, error } = await client.rpc("save_diary_draft", {
        target_group: group.id,
        draft_body: body,
      });
      if (error || typeof data !== "string") {
        setErrorMessage(error?.code === "42501"
          ? "下書きを保存できませんでした。日記一覧で今の番を確認してください。"
          : saveFailure);
        setStatus("idle");
      } else {
        setSavedDraft({ id: data, body });
        setStatus("idle");
      }
    } catch {
      setErrorMessage(saveFailure);
      setStatus("idle");
    } finally {
      requestPending.current = false;
    }
  }

  async function publishDraft() {
    if (requestPending.current || !canPublish || !savedDraft) return;

    requestPending.current = true;
    setStatus("publishing");
    setErrorMessage("");
    const failure = "日記を渡せませんでした。日記一覧で今の番と共有状況を確認してください。";
    try {
      const { data, error } = await client.rpc("publish_diary_draft", {
        target_group: group.id,
        target_draft: savedDraft.id,
        expected_body: savedDraft.body,
      });
      if (!error && typeof data === "string") {
        if (editorActive.current) {
          onShared(data);
          router.replace(groupLink);
        }
        return;
      }
      switch (error?.code) {
        case "40001":
          setSavedDraft(null);
          setErrorMessage("保存済みの本文が変わりました。今の本文を保存し直してから渡してください。");
          break;
        case "P0002":
          setErrorMessage("この下書きを渡せませんでした。日記一覧で共有状況を確認してください。");
          break;
        case "42501":
          setErrorMessage("日記を渡せませんでした。日記一覧で今の番を確認してください。");
          break;
        case "22023":
          setErrorMessage("次に日記を書くメンバーがいないため、渡せませんでした。");
          break;
        default:
          setErrorMessage(failure);
      }
    } catch {
      setErrorMessage(failure);
    }
    requestPending.current = false;
    setStatus("idle");
  }

  const draftState = status === "saving"
    ? "下書きを保存中…"
    : hasUnsavedChanges
      ? "未保存の変更があります。"
      : savedDraft ? "下書き保存済み" : "";

  return (
    <>
      <Link className="back-link" href={groupLink}>← 日記一覧</Link>
      <article className="paper">
        <p className="paper-label">{group.name}</p>
        <h1>日記を書く</h1>
        <form onSubmit={saveDraft}>
          <label className="write-label" htmlFor="diary-body">本文</label>
          <textarea
            id="diary-body"
            className="paper-body write-body"
            rows={6}
            aria-describedby="write-note"
            value={body}
            readOnly={busy}
            onChange={(event) => {
              setBody(event.target.value);
              setErrorMessage("");
              setStatus("idle");
            }}
          />
          <p id="write-note" className="muted">下書きは自分だけが読めます。</p>
          <p className="draft-state" role="status">{draftState}</p>
          <div className="draft-actions">
            <button className="write-link draft-save" type="submit" disabled={busy || !body.trim() || !hasUnsavedChanges}>
              下書きを保存
            </button>
            <button
              className="write-link"
              type="button"
              aria-describedby="publish-note"
              disabled={busy || !canPublish}
              onClick={publishDraft}
            >
              {status === "publishing" ? "共有しています…" : "グループに共有して渡す"}
            </button>
          </div>
          <p id="publish-note" className="muted publish-note">
            {canPublish ? `本文を「${group.name}」のメンバーに共有し、次の人に番を渡します。` : "本文を保存すると、グループに共有して渡せます。"}
          </p>
          {errorMessage && <p className="draft-error" role="alert">{errorMessage}</p>}
        </form>
      </article>
    </>
  );
}

type DiaryContentProps = Selection & { client: SupabaseClient; user: User };

function DiarySession(props: DiaryContentProps) {
  const [sharedEntryId, setSharedEntryId] = useState<string>();
  return (
    <DiaryContent
      key={JSON.stringify([props.entryId, props.writing])}
      {...props}
      sharedEntryId={sharedEntryId}
      onShared={setSharedEntryId}
    />
  );
}

function DiaryContent({
  client, user, groupId, entryId, writing, sharedEntryId, onShared,
}: DiaryContentProps & { sharedEntryId?: string; onShared: (entryId: string) => void }) {
  const router = useRouter();
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [leftGroup, setLeftGroup] = useState(false);
  const [view, setView] = useState<View | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (leftGroup) return;
    let active = true;
    loadView(client, { groupId, entryId, writing }).then(
      (next) => { if (active) setView(next); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [client, groupId, entryId, writing, attempt, leftGroup]);

  if (leftGroup) return <p role="status">グループを退出しました。</p>;
  if (failed) return <><p role="alert">日記を読み込めませんでした。</p>
    <button className="back-link" onClick={() => { setFailed(false); setAttempt((n) => n + 1); }}>再試行</button></>;
  if (!view) return <p role="status">読み込み中…</p>;
  if (view.kind === "missing") return <><h1>日記を開けません</h1><Link className="back-link" href="/">マイグループへ</Link></>;
  if (view.kind === "groups" && creatingGroup) {
    return <GroupMembershipForm client={client} user={user} onCancel={() => setCreatingGroup(false)} />;
  }
  if (view.kind === "groups") {
    const myTurnGroups = view.groups.filter((group) => group.is_my_turn);
    return (
      <>
        <div className="group-header">
          <h1>マイグループ</h1>
          {view.groups.length > 0 && (
            <button className="write-link draft-save" type="button" onClick={() => setCreatingGroup(true)}>グループを作る</button>
          )}
        </div>
        {myTurnGroups.length > 0 && (
          <section className="turn-card is-mine" aria-labelledby="my-turn-title">
            <span className="turn-icon" aria-hidden="true"><PencilIcon /></span>
            <div className="turn-copy">
              <h2 className="turn-title" id="my-turn-title">あなたの番です</h2>
              <p className="turn-text">{turnNote.mine}</p>
              <ul className="turn-groups">
                {myTurnGroups.map((group) => (
                  <li key={group.id}>
                    <span className="turn-group-name">{group.name}</span>
                    {/* Open the notebook first so the previous entry can be read before writing. */}
                    <Link className="write-link" href={`/?group=${group.id}`} aria-label={`「${group.name}」を開く`}>開く</Link>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}
        <h2 className="section-heading">参加中のグループ</h2>
        {view.groups.length === 0 ? (
          <div className="empty-card">
            <span className="notebook-icon" aria-hidden="true" />
            <p className="empty-title">参加中のグループはありません</p>
            <p className="muted">グループを作って友だちを招待するか、届いた招待リンクから参加できます。</p>
            <button className="write-link" type="button" onClick={() => setCreatingGroup(true)}>グループを作る</button>
          </div>
        ) : (
          <div className="group-list">
            {view.groups.map((group) => (
              <Link className="group-card" key={group.id} href={`/?group=${group.id}`}>
                <span className="notebook-icon" aria-hidden="true" />
                <span className="row-copy">
                  <strong>{group.name}</strong>
                  <span className={`status-pill is-${turnState(group)}`}>{turnLabel(group)}</span>
                </span>
                <span className="chevron" aria-hidden="true">›</span>
              </Link>
            ))}
          </div>
        )}
        <TurnEmailPreference client={client} hasVerifiedEmail={Boolean(user.email && user.email_confirmed_at)} />
      </>
    );
  }

  const groupLink = `/?group=${view.group.id}`;
  if (view.kind === "write") {
    return <DiaryDraft client={client} group={view.group} draft={view.draft} onShared={onShared} />;
  }
  if (view.kind === "entries") {
    const state = turnState(view.turn);
    const waiting = state === "waiting";
    const canInvite = view.group.created_by === user.id;
    return (
      <>
        <Link className="back-link" href="/">← マイグループ</Link>
        <h1>{view.group.name}</h1>
        {sharedEntryId && view.entries.some((entry) => entry.id === sharedEntryId) && (
          <p className="share-status" role="status">日記を共有しました。</p>
        )}
        <section className={`turn-card is-${state}`} aria-label="日記の順番">
          <span className="turn-icon" aria-hidden="true">{waiting ? <PeopleIcon /> : <PencilIcon />}</span>
          <div className="turn-copy">
            <p className="turn-title">{turnLabel(view.turn)}</p>
            <p className="turn-text">{turnNote[state]}</p>
          </div>
          {state === "mine" && <Link className="write-link" href={`${groupLink}&write=1`}>日記を書く</Link>}
          {waiting && (
            <button className="write-link draft-save" type="button" onClick={() => setAttempt((n) => n + 1)}>
              参加状況を更新
            </button>
          )}
        </section>
        {waiting && canInvite && <InviteLink client={client} groupId={view.group.id} />}
        <h2 className="section-heading">日記一覧 <span className="count-pill">{view.entries.length}件</span></h2>
        {view.entries.length === 0 ? (
          <div className="empty-card">
            <span className="notebook-icon" aria-hidden="true" />
            <p className="empty-title">共有された日記はまだありません</p>
            <p className="muted">日記が共有されると、ここに新しい順で並びます。</p>
          </div>
        ) : (
          <ul className="entry-list">
            {view.entries.map((entry) => (
              <li key={entry.id}>
                <Link className="entry-card" href={`${groupLink}&entry=${entry.id}`}>
                  <Avatar name={entry.author_name} />
                  <span className="entry-copy">
                    <span className="entry-head">
                      <strong>{entry.author_name}</strong>
                      <time dateTime={entry.shared_at}>{date.format(new Date(entry.shared_at))}</time>
                    </span>
                    <span className="entry-excerpt">{entry.body}</span>
                  </span>
                  <span className="chevron" aria-hidden="true">›</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <section className="group-settings" aria-labelledby="group-settings-title">
          <h2 className="section-heading" id="group-settings-title">グループの管理</h2>
          {!waiting && canInvite && <InviteLink client={client} groupId={view.group.id} headingLevel={3} />}
          <LeaveGroup
            client={client}
            groupId={view.group.id}
            groupName={view.group.name}
            membershipId={view.membershipId}
            onLeft={() => {
              setLeftGroup(true);
              setView(null);
              router.replace("/");
            }}
          />
        </section>
      </>
    );
  }

  return (
    <>
      <Link className="back-link" href={groupLink}>← 日記一覧</Link>
      <article className="paper">
        <p className="paper-label">{view.group.name}</p>
        <h1><time dateTime={view.entry.shared_at}>{date.format(new Date(view.entry.shared_at))}</time>の日記</h1>
        <p className="entry-meta">{view.entry.author_name}</p>
        <div className="paper-body reader-body">{view.entry.body}</div>
        <DiaryReactions client={client} entryId={view.entry.id} userId={user.id} />
      </article>
    </>
  );
}

export default function DiaryReader({ groupId, entryId, writing }: Selection) {
  const inviteToken = useSyncExternalStore(subscribeToInviteLink, readInviteToken, () => null);
  const [user, setUser] = useState<User | null | undefined>();
  const [signingOut, setSigningOut] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  const client = supabase;

  useEffect(() => {
    if (!client) return;
    const { data } = client.auth.onAuthStateChange((_event, session) => setUser(session?.user ?? null));
    return () => data.subscription.unsubscribe();
  }, [client]);

  if (!client) return <main className="preview-shell">Supabase の接続設定を確認してください。</main>;
  if (user === undefined) return <main className="preview-shell"><p role="status">ログイン状態を確認中…</p></main>;
  if (!user) return <Login key={inviteToken} client={client} inviteToken={inviteToken} />;

  async function signOut() {
    if (!client) return;
    setSigningOut(true);
    setLogoutError(false);
    try {
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) setLogoutError(true);
    } catch {
      setLogoutError(true);
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="preview-shell">
      <header className="app-header">
        <Link className="brand" href="/">Tsuzuria</Link>
        <button className="switch-account" onClick={signOut} disabled={signingOut}>ログアウト</button>
      </header>
      <main className="app-content">
        {logoutError && <p role="alert">ログアウトできませんでした。もう一度お試しください。</p>}
        {inviteToken !== null
          ? <GroupMembershipForm key={JSON.stringify([user.id, inviteToken])} client={client} user={user} inviteToken={inviteToken} onCancel={clearInviteLink} />
          : <DiarySession key={JSON.stringify([user.id, groupId])} client={client} user={user} groupId={groupId} entryId={entryId} writing={writing} />}
      </main>
    </div>
  );
}
