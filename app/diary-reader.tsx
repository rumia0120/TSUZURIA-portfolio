"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { AccountSettings } from "./account-settings";
import { ConfirmDialog } from "./confirm-dialog";
import { mailLink, supabase } from "./diary-client";
import type { Draft } from "./diary-draft";
import { DiaryDraft } from "./diary-draft";
import { clearInviteLink, GroupMembershipForm, InviteLink, LeaveGroup, readInviteToken, subscribeToInviteLink } from "./diary-groups";
import type { Member } from "./diary-members";
import { MemberList, MemberManagement, readMembers } from "./diary-members";
import { DiaryReactions } from "./diary-reactions";
import { Avatar, PencilIcon, PeopleIcon } from "./diary-ui";
import { clearDraftCopies, clearDraftCopy, hasDraftCopies } from "./draft-copy";
import { Login, NewPassword } from "./login";
import { SiteFooter } from "./site-footer";
import { GuardedLink, UnsavedTextProvider, useUnsavedText } from "./unsaved-text";

type Selection = { groupId?: string; entryId?: string; writing?: boolean };
type Turn = { writer_name: string | null; is_my_turn: boolean };
type Group = { id: string; name: string };
type Entry = { id: string; body: string; shared_at: string; author_name: string; is_mine: boolean };
type View =
  | { kind: "groups"; groups: (Group & Turn)[]; displayName: string | null }
  | { kind: "entries"; group: Group; entries: Entry[]; members: Member[]; me: Member }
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
    const [groups, profile] = await Promise.all([
      client.rpc("read_my_diary_groups").order("name"),
      // RLS limits profile reads to the signed-in reader's own row.
      client.from("profiles").select("display_name").maybeSingle(),
    ]);
    if (groups.error) throw groups.error;
    if (profile.error) throw profile.error;
    return { kind: "groups", groups: groups.data, displayName: profile.data?.display_name ?? null };
  }
  if (!uuid.test(groupId) || (entryId && !uuid.test(entryId))) return { kind: "missing" };

  const group = await client.from("diary_groups").select("id, name").eq("id", groupId).maybeSingle();
  if (group.error) throw group.error;
  if (!group.data) return { kind: "missing" };

  if (writing) {
    const turn = await client.rpc("read_diary_turn", { target_group: groupId }).maybeSingle<Turn>();
    if (turn.error) throw turn.error;
    if (!turn.data?.is_my_turn) return { kind: "missing" };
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
  const [entries, members] = await Promise.all([
    shared.order("shared_at", { ascending: false }),
    readMembers(client, groupId),
  ]);
  if (entries.error) throw entries.error;
  const me = members.find((member) => member.is_me);
  return me ? { kind: "entries", group: group.data, entries: entries.data, members, me } : { kind: "missing" };
}

type DeleteEntryProps = { client: SupabaseClient; entryId: string; onDeleted: () => void };

function DeleteEntry({ client, entryId, onDeleted }: DeleteEntryProps) {
  const [asking, setAsking] = useState(false);

  async function deleteEntry() {
    try {
      const { error } = await client.rpc("delete_diary_entry", { target_entry: entryId, is_shared: true });
      if (error?.code === "P0002") return "この日記は見つかりませんでした。すでに消えていないか、日記一覧で確かめてください。";
      if (error) throw error;
    } catch {
      return "日記を消せませんでした。もう一度お試しください。";
    }
    onDeleted();
  }

  return (
    <>
      <button className="back-link danger-link" type="button" onClick={() => setAsking(true)}>この日記を消す</button>
      {asking && (
        <ConfirmDialog
          title="この日記を消しますか？"
          confirmLabel="消す"
          pendingLabel="消しています…"
          onConfirm={deleteEntry}
          onClose={() => setAsking(false)}
        >
          <p>グループの全員から見えなくなり、届いたリアクションも消えます。元に戻せません。</p>
          <p>すでに読まれた内容や、画面を写したものまでは消せません。</p>
        </ConfirmDialog>
      )}
    </>
  );
}

type DiaryContentProps = Selection & { client: SupabaseClient; user: User; onAccountDeleted: () => Promise<void> };

function DiarySession(props: DiaryContentProps) {
  // Outlives the screens of one group, so that the list can tell what was just done on another screen.
  const [notice, setNotice] = useState("");
  return (
    <DiaryContent
      key={JSON.stringify([props.entryId, props.writing])}
      {...props}
      notice={notice}
      onNotice={setNotice}
    />
  );
}

function DiaryContent({
  client, user, groupId, entryId, writing, onAccountDeleted, notice, onNotice,
}: DiaryContentProps & { notice: string; onNotice: (notice: string) => void }) {
  const router = useRouter();
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [leftGroup, setLeftGroup] = useState(false);
  const [removals, setRemovals] = useState(0);
  const [view, setView] = useState<View | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const onList = !entryId && !writing;

  useEffect(() => {
    if (!onList) onNotice("");
  }, [onList, onNotice]);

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
    const justRegistered = mailLink === "signup";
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
            <p className="empty-title">{justRegistered ? "登録が終わりました" : "参加中のグループはありません"}</p>
            <p>友だちから招待リンクが届いている方は、<strong>そのリンクをもう一度開いてください。</strong>グループに参加できます。</p>
            <p className="muted">自分でグループを作って、友だちを招待することもできます。</p>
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
        <AccountSettings client={client} user={user} displayName={view.displayName} onDeleted={onAccountDeleted} />
      </>
    );
  }

  const groupLink = `/?group=${view.group.id}`;
  if (view.kind === "write") {
    return <DiaryDraft client={client} userId={user.id} group={view.group} draft={view.draft} onShared={() => onNotice("日記を共有しました。")} />;
  }
  if (view.kind === "entries") {
    const { group, members, me } = view;
    const writer = members.find((member) => member.is_writer);
    const manager = members.find((member) => member.is_manager);
    const turn = { writer_name: writer?.display_name ?? null, is_my_turn: me.is_writer };
    const state = turnState(turn);
    const waiting = state === "waiting";
    // A new key drops the link on screen after a removal, because the removal cancels it.
    const invite = <InviteLink key={removals} client={client} groupId={group.id} headingLevel={waiting ? 2 : 3} />;
    return (
      <>
        <Link className="back-link" href="/">← マイグループ</Link>
        <h1>{group.name}</h1>
        {notice && <p className="share-status" role="status">{notice}</p>}
        <section className={`turn-card is-${state}`} aria-label="日記の順番">
          <span className="turn-icon" aria-hidden="true">{waiting ? <PeopleIcon /> : <PencilIcon />}</span>
          <div className="turn-copy">
            <p className="turn-title">{turnLabel(turn)}</p>
            <p className="turn-text">{turnNote[state]}</p>
          </div>
          {state === "mine" && <Link className="write-link" href={`${groupLink}&write=1`}>日記を書く</Link>}
          {waiting && (
            <button className="write-link draft-save" type="button" onClick={() => setAttempt((n) => n + 1)}>
              参加状況を更新
            </button>
          )}
        </section>
        {waiting && me.is_manager && invite}
        <MemberList members={members} />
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
          {me.is_manager ? (
            <>
              {!waiting && invite}
              <MemberManagement
                client={client}
                group={group}
                members={members}
                onRemoved={(member) => {
                  onNotice(`${member.display_name}さんを外しました。`);
                  setRemovals((n) => n + 1);
                  setAttempt((n) => n + 1);
                }}
              />
            </>
          ) : (
            manager && <p className="muted">招待とメンバーの変更は、{manager.display_name}さんができます。</p>
          )}
          <LeaveGroup
            client={client}
            group={group}
            me={me}
            memberCount={members.length}
            onLeft={() => {
              clearDraftCopy(user.id, group.id);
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
      {view.entry.is_mine && (
        <DeleteEntry client={client} entryId={view.entry.id} onDeleted={() => {
          onNotice("日記を消しました。");
          router.replace(groupLink);
        }} />
      )}
    </>
  );
}

function LogoutButton({ client, userId }: { client: SupabaseClient; userId: string }) {
  const unsaved = useUnsavedText();
  const [asking, setAsking] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signOut() {
    setSigningOut(true);
    setFailed(false);
    // The next person to use this browser must not find the text.
    clearDraftCopies(userId);
    try {
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <>
      <button className="switch-account" type="button" disabled={signingOut} onClick={() => {
        if (unsaved || hasDraftCopies(userId)) setAsking(true);
        else void signOut();
      }}>ログアウト</button>
      {failed && <p className="draft-error" role="alert">ログアウトできませんでした。もう一度お試しください。</p>}
      {asking && (
        <ConfirmDialog
          title="保存していない文章があります"
          confirmLabel="消してログアウト"
          onConfirm={signOut}
          onClose={() => setAsking(false)}
        >
          <p>ログアウトすると、この端末に残っている書きかけの文章が消えます。残したいときは、先に下書きを保存してください。</p>
        </ConfirmDialog>
      )}
    </>
  );
}

const usedLink = "開いたリンクは、期限が切れているか、すでに使われています。";

export default function DiaryReader({ groupId, entryId, writing }: Selection) {
  const inviteToken = useSyncExternalStore(subscribeToInviteLink, readInviteToken, () => null);
  const [user, setUser] = useState<User | null | undefined>();
  const [choosingPassword, setChoosingPassword] = useState(mailLink === "recovery");
  const [notice, setNotice] = useState("");
  const client = supabase;

  useEffect(() => {
    if (!client) return;
    const { data } = client.auth.onAuthStateChange((event, session) => {
      setUser(session?.user ?? null);
      if (!session) setChoosingPassword(false);
      if (event === "SIGNED_IN" || event === "SIGNED_OUT") setNotice("");
      if (event === "INITIAL_SESSION" && mailLink === "failed") {
        window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
        setNotice(session
          ? `${usedLink}パスワードを変えたいときは、ログアウトして「パスワードを忘れた方」から新しいメールを受け取ってください。`
          : `${usedLink}まずログインをお試しください。できないときは、下のボタンから新しいメールを受け取れます。`);
      }
    });
    return () => data.subscription.unsubscribe();
  }, [client]);

  if (!client) return <main className="preview-shell">Supabase の接続設定を確認してください。</main>;
  if (user === undefined) return <main className="preview-shell"><p role="status">ログイン状態を確認中…</p></main>;
  if (!user) return <Login key={inviteToken} client={client} inviteToken={inviteToken} notice={notice} />;

  async function finishDeletion(userId: string) {
    clearDraftCopies(userId);
    // The account is already gone, so there is nothing to undo when this request fails.
    await client?.auth.signOut({ scope: "local" }).catch(() => {});
    setNotice("退会しました。日記とアカウントの情報を消しました。ご利用ありがとうございました。");
  }

  return (
    <UnsavedTextProvider>
      <div className="preview-shell">
        <header className="app-header">
          <GuardedLink className="brand" href="/">Tsuzuria</GuardedLink>
          <LogoutButton client={client} userId={user.id} />
        </header>
        <main className="app-content">
          {notice && (
            <div className="app-notice" role="status">
              <p>{notice}</p>
              <button className="back-link" type="button" onClick={() => setNotice("")}>閉じる</button>
            </div>
          )}
          {choosingPassword ? (
            <NewPassword
              client={client}
              email={user.email}
              onChanged={() => {
                setChoosingPassword(false);
                setNotice("パスワードを変更しました。");
              }}
              onSkip={() => setChoosingPassword(false)}
            />
          ) : inviteToken !== null ? (
            <GroupMembershipForm key={JSON.stringify([user.id, inviteToken])} client={client} user={user} inviteToken={inviteToken} onCancel={clearInviteLink} />
          ) : (
            <DiarySession
              key={JSON.stringify([user.id, groupId])}
              client={client}
              user={user}
              groupId={groupId}
              entryId={entryId}
              writing={writing}
              onAccountDeleted={() => finishDeletion(user.id)}
            />
          )}
        </main>
        <SiteFooter />
      </div>
    </UnsavedTextProvider>
  );
}
