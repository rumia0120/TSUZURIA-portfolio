"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { RefObject } from "react";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { AccountSettings } from "./account-settings";
import { ConfirmDialog } from "./confirm-dialog";
import { loginIsStored, mailLink, supabase, turnEmailEnabled } from "./diary-client";
import type { Draft } from "./diary-draft";
import { DiaryDraft, readDraft } from "./diary-draft";
import { clearInviteLink, GroupMembershipForm, InviteLink, LeaveGroup, readInviteToken, subscribeToInviteLink } from "./diary-groups";
import type { Member } from "./diary-members";
import { MemberList, MemberManagement, readMembers } from "./diary-members";
import { DiaryReactions } from "./diary-reactions";
import { Avatar, PencilIcon, PeopleIcon } from "./diary-ui";
import { clearDraftCopies, clearDraftCopy, hasDraftCopies } from "./draft-copy";
import { Login, NewPassword } from "./login";
import { ScreenHeading } from "./screen-heading";
import { SiteFooter } from "./site-footer";
import { GuardedLink, UnsavedTextProvider, useUnsavedText } from "./unsaved-text";

type Selection = { groupId?: string; entryId?: string; writing?: boolean };
const screenKey = ({ groupId, entryId, writing }: Selection) => JSON.stringify([groupId, entryId, Boolean(writing)]);
type Turn = { writer_name: string | null; is_my_turn: boolean };
type Group = { id: string; name: string };
type Entry = { id: string; body: string; shared_at: string; author_name: string; is_mine: boolean };
type View =
  | { kind: "groups"; groups: (Group & Turn)[]; displayName: string | null }
  | { kind: "entries"; group: Group; entries: Entry[]; members: Member[]; me: Member }
  | { kind: "write"; group: Group; draft: Draft | null }
  | { kind: "entry"; group: Group; entry: Entry }
  | { kind: "missing"; what: keyof typeof missingReason };

// The reasons stay the same whether or not the diary exists, so that they tell nothing to an outsider.
const missingReason = {
  group: "参加していないか、退出したグループの日記は読めません。",
  entry: "消された日記や、参加する前に共有された日記は読めません。",
  turn: "今はあなたの番ではありません。番が来ると書けます。",
};

const date = new Intl.DateTimeFormat("ja-JP", {
  dateStyle: "long",
  timeZone: "Asia/Tokyo",
});
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

// Two lines of a diary fit in the list. A screen reader would otherwise read the whole text as the name of the link.
function excerpt(body: string): string {
  const letters = Array.from(body);
  return letters.length > 200 ? `${letters.slice(0, 200).join("")}…` : body;
}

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

const lookHere = turnEmailEnabled ? "" : "お知らせは届かないので、この画面で確かめてください。";
const turnNote: Record<TurnState, string> = {
  mine: "書けるときに日記を書いて、次の人へ渡せます。",
  other: `日記が共有されると、下の一覧に増えます。${lookHere}`,
  waiting: `3人そろうと始まります。${lookHere}`,
};

// Who came while the reader was away, for example in the chat app where the invite link was sent.
function arrival(before: View | null, now: View): string {
  if (before?.kind !== "entries" || now.kind !== "entries") return "";
  const started = ({ members }: { members: Member[] }) => members.some((member) => member.is_writer);
  if (!started(before) && started(now)) return "3人そろいました。";
  const newcomers = now.members.filter(({ id }) => !before.members.some((member) => member.id === id));
  return newcomers.length > 0 ? `${newcomers.map((member) => `${member.display_name}さん`).join("と")}が参加しました。` : "";
}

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
  if (!uuid.test(groupId)) return { kind: "missing", what: "group" };
  if (entryId && !uuid.test(entryId)) return { kind: "missing", what: "entry" };

  const group = await client.from("diary_groups").select("id, name").eq("id", groupId).maybeSingle();
  if (group.error) throw group.error;
  if (!group.data) return { kind: "missing", what: "group" };

  if (writing) {
    const turn = await client.rpc("read_diary_turn", { target_group: groupId }).maybeSingle<Turn>();
    if (turn.error) throw turn.error;
    if (!turn.data?.is_my_turn) return { kind: "missing", what: "turn" };
    return { kind: "write", group: group.data, draft: await readDraft(client, groupId) };
  }

  const shared = client.rpc("read_shared_diary_entries", {
    target_group: groupId,
    ...(entryId ? { target_entry: entryId } : {}),
  });
  if (entryId) {
    const { data, error } = await shared.maybeSingle<Entry>();
    if (error) throw error;
    return data ? { kind: "entry", group: group.data, entry: data } : { kind: "missing", what: "entry" };
  }
  const [entries, members] = await Promise.all([
    shared.order("shared_at", { ascending: false }),
    readMembers(client, groupId),
  ]);
  if (entries.error) throw entries.error;
  const me = members.find((member) => member.is_me);
  return me ? { kind: "entries", group: group.data, entries: entries.data, members, me } : { kind: "missing", what: "group" };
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
          danger
          title="この日記を消しますか？"
          confirmLabel="消す"
          pendingLabel="消しています…"
          onConfirm={deleteEntry}
          onClose={() => setAsking(false)}
        >
          <p>グループの全員から見えなくなり、届いたリアクションも消えます。元に戻せません。消しても、書く番は変わりません。</p>
          <p>すでに読まれた内容や、画面を写したものまでは消せません。</p>
        </ConfirmDialog>
      )}
    </>
  );
}

// Asks again who has joined. Nothing else on the screen changes when nobody has, so it also says how many there are.
function JoinCheck({ count, onCheck }: { count: number; onCheck: () => Promise<void> }) {
  const [status, setStatus] = useState<"idle" | "checking" | "checked" | "failed">("idle");
  const answer = {
    idle: "",
    checking: "確かめています…",
    checked: `今は${count}人です。`,
    failed: "確かめられませんでした。もう一度お試しください。",
  };

  async function check() {
    if (status === "checking") return;
    setStatus("checking");
    try {
      await onCheck();
      setStatus("checked");
    } catch {
      setStatus("failed");
    }
  }

  return (
    <div className="turn-check">
      <button className="write-link draft-save" type="button" aria-disabled={status === "checking" || undefined} onClick={check}>参加状況を更新</button>
      <p className="muted" role="status">{answer[status]}</p>
    </div>
  );
}

// Takes the focus, so that the result is seen and read out from anywhere on the page.
function DoneNotice({ children }: { children: string }) {
  const notice = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    window.scrollTo(0, 0);
    notice.current?.focus({ preventScroll: true });
  }, []);

  return <p className="share-status" ref={notice} tabIndex={-1}>{children}</p>;
}

// The result of something just done. It belongs to the list of one group, or to マイグループ when there is no group.
type Done = { text: string; groupId?: string };

// The cards opened on the way here, each with its distance from the top of the window: first in マイグループ, then in the list of a group.
type Trail = ({ card: string; top: number } | undefined)[];

type DiaryContentProps = Selection & {
  client: SupabaseClient;
  user: User;
  done: Done | null;
  onDone: (done: Done | null) => void;
  trailRef: RefObject<Trail>;
  onAccountDeleted: () => Promise<void>;
};

function DiaryContent({
  client, user, groupId, entryId, writing, done, onDone, trailRef, onAccountDeleted,
}: DiaryContentProps) {
  const router = useRouter();
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [leftGroup, setLeftGroup] = useState(false);
  const [view, setView] = useState<View | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const onList = !entryId && !writing;
  const listShown = view?.kind === "groups" || view?.kind === "entries";
  const depth = groupId ? 1 : 0;
  const doneNotice = onList && done && done.groupId === groupId && <DoneNotice key={done.text}>{done.text}</DoneNotice>;

  useEffect(() => {
    if (leftGroup) return;
    let active = true;
    loadView(client, { groupId, entryId, writing }).then(
      (next) => { if (active) setView(next); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [client, groupId, entryId, writing, attempt, leftGroup]);

  useEffect(() => {
    if (!onList) return;
    let active = true;
    // The turn may have moved while this tab was in the background. When this fails, the screen stays as it is.
    function lookAgain() {
      if (document.visibilityState !== "visible") {
        // By the time the reader comes back, the turn may have gone round, and an old result would only confuse.
        onDone(null);
        return;
      }
      loadView(client, { groupId }).then((next) => {
        if (!active) return;
        const text = arrival(view, next);
        setView(next);
        setFailed(false);
        if (text) onDone({ text, groupId });
      }, () => {});
    }
    document.addEventListener("visibilitychange", lookAgain);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", lookAgain);
    };
  }, [client, groupId, onList, attempt, view, onDone]);

  // Back on a list, the reader goes on from the card that was open. The browser loses the place, because the list has to load first.
  useLayoutEffect(() => {
    if (!listShown) return;
    const opened = trailRef.current[depth];
    trailRef.current = trailRef.current.slice(0, depth);
    const card = opened && document.getElementById(opened.card);
    if (!card) return;
    window.scrollBy(0, card.getBoundingClientRect().top - opened.top);
    // This also brings the card into view when the window became lower meanwhile, as when a phone is turned.
    card.focus();
  }, [listShown, depth, trailRef]);

  function remember(card: string) {
    trailRef.current[depth] = { card, top: document.getElementById(card)!.getBoundingClientRect().top };
  }

  async function checkMembers() {
    const next = await loadView(client, { groupId });
    const text = arrival(view, next);
    setView(next);
    if (text) onDone({ text, groupId });
  }

  if (leftGroup) return null;
  if (failed) {
    return (
      <div className="screen-message">
        <ScreenHeading name="読み込めませんでした" />
        <p role="alert">日記を読み込めませんでした。通信の状態を確かめて、もう一度お試しください。</p>
        <button className="write-link" type="button" onClick={() => { setFailed(false); setAttempt((n) => n + 1); }}>再試行</button>
      </div>
    );
  }
  if (!view) return <p className="screen-loading" role="status">読み込み中…</p>;
  if (view.kind === "missing") {
    return (
      <div className="screen-message">
        <ScreenHeading name="日記を開けません" />
        <p>{missingReason[view.what]}</p>
        {view.what === "group"
          ? <Link className="write-link" href="/">マイグループへ</Link>
          : <Link className="write-link" href={`/?group=${groupId}`}>日記一覧へ</Link>}
      </div>
    );
  }
  if (view.kind === "groups" && creatingGroup) {
    return <GroupMembershipForm client={client} user={user} onCancel={() => setCreatingGroup(false)} />;
  }
  if (view.kind === "groups") {
    const justRegistered = mailLink === "signup";
    const myTurnGroups = view.groups.filter((group) => group.is_my_turn);
    return (
      <>
        <div className="group-header">
          <ScreenHeading name="マイグループ" />
          {view.groups.length > 0 && (
            <button className="write-link draft-save" type="button" onClick={() => setCreatingGroup(true)}>グループを作る</button>
          )}
        </div>
        {doneNotice}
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
                    <Link id={`turn-${group.id}`} className="write-link" href={`/?group=${group.id}`} onNavigate={() => remember(`turn-${group.id}`)} aria-label={`「${group.name}」を開く`}>開く</Link>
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
            <p className="empty-title">{justRegistered ? "登録とログインができました" : "参加中のグループはありません"}</p>
            {justRegistered
              ? <p><strong>友だちから届いた招待リンクを、もう一度開いてください。</strong>グループに参加できます。</p>
              : <p>友だちから招待リンクが届いている方は、<strong>そのリンクを開いてください。</strong>グループに参加できます。</p>}
            {justRegistered && <p className="muted">ログインの画面が出たら、登録したメールアドレスとパスワードを入れてください。</p>}
            <p className="muted">招待リンクがない方は、グループを作って友だちを招待できます。</p>
            <button className={`write-link${justRegistered ? " draft-save" : ""}`} type="button" onClick={() => setCreatingGroup(true)}>グループを作る</button>
          </div>
        ) : (
          <ul className="group-list">
            {view.groups.map((group) => (
              <li key={group.id}>
                <Link id={`group-${group.id}`} className="group-card" href={`/?group=${group.id}`} onNavigate={() => remember(`group-${group.id}`)}>
                  <span className="notebook-icon" aria-hidden="true" />
                  <span className="row-copy">
                    <strong>{group.name}</strong>
                    <span className={`status-pill is-${turnState(group)}`}>{turnLabel(group)}</span>
                  </span>
                  <span className="chevron" aria-hidden="true">›</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <AccountSettings client={client} user={user} displayName={view.displayName} onDeleted={onAccountDeleted} />
      </>
    );
  }

  const groupLink = `/?group=${view.group.id}`;
  if (view.kind === "write") {
    return <DiaryDraft client={client} userId={user.id} group={view.group} draft={view.draft} onShared={() => onDone({ text: "日記を共有しました。", groupId })} />;
  }
  if (view.kind === "entries") {
    const { group, members, me } = view;
    const writer = members.find((member) => member.is_writer);
    const manager = members.find((member) => member.is_manager);
    const turn = { writer_name: writer?.display_name ?? null, is_my_turn: me.is_writer };
    const state = turnState(turn);
    const waiting = state === "waiting";
    // New members give a new key, which drops the link on screen: a removal cancels it, and someone who joined may have used it.
    const invite = <InviteLink key={members.map((member) => member.id).join()} client={client} groupId={group.id} waiting={waiting} />;
    return (
      <>
        <Link className="back-link" href="/">← マイグループ</Link>
        <ScreenHeading name="日記一覧">{group.name}</ScreenHeading>
        {doneNotice}
        <section className={`turn-card is-${state}`} aria-label="日記の順番">
          <span className="turn-icon" aria-hidden="true">{waiting ? <PeopleIcon /> : <PencilIcon />}</span>
          <div className="turn-copy">
            <p className="turn-title">{turnLabel(turn)}</p>
            <p className="turn-text">{turnNote[state]}</p>
          </div>
          {state === "mine" && <Link className="write-link" href={`${groupLink}&write=1`}>日記を書く</Link>}
          {waiting && <JoinCheck count={members.length} onCheck={checkMembers} />}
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
                <Link id={`entry-${entry.id}`} className="entry-card" href={`${groupLink}&entry=${entry.id}`} onNavigate={() => remember(`entry-${entry.id}`)}>
                  <Avatar name={entry.author_name} />
                  <span className="entry-copy">
                    <span className="entry-head">
                      <strong>{entry.author_name}</strong>
                      <time dateTime={entry.shared_at}>{date.format(new Date(entry.shared_at))}</time>
                    </span>
                    <span className="entry-excerpt">{excerpt(entry.body)}</span>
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
                  onDone({ text: `${member.display_name}さんを外しました。`, groupId });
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
              onDone({ text: `「${group.name}」から退出しました。` });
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
        <ScreenHeading name="日記"><time dateTime={view.entry.shared_at}>{date.format(new Date(view.entry.shared_at))}</time>の日記</ScreenHeading>
        <p className="entry-meta">{view.entry.author_name}</p>
        <div className="paper-body reader-body">{view.entry.body}</div>
        <DiaryReactions client={client} entryId={view.entry.id} userId={user.id} />
      </article>
      {view.entry.is_mine && (
        <DeleteEntry client={client} entryId={view.entry.id} onDeleted={() => {
          onDone({ text: "日記を消しました。", groupId });
          router.replace(groupLink);
        }} />
      )}
    </>
  );
}

function LogoutButton({ userId, onSignOut }: { userId: string; onSignOut: () => Promise<boolean> }) {
  const unsaved = useUnsavedText();
  const [asking, setAsking] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signOut() {
    setSigningOut(true);
    setFailed(false);
    // The next person to use this browser must not find the text.
    clearDraftCopies(userId);
    setFailed(!await onSignOut());
    setSigningOut(false);
  }

  return (
    <>
      <button className="switch-account" type="button" aria-disabled={signingOut || undefined} onClick={() => {
        if (signingOut) return;
        if (unsaved || hasDraftCopies(userId)) setAsking(true);
        else void signOut();
      }}>ログアウト</button>
      {failed && <p className="draft-error" role="alert">ログアウトできませんでした。もう一度お試しください。</p>}
      {asking && (
        <ConfirmDialog
          danger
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
  const [done, setDone] = useState<Done | null>(null);
  const signingOut = useRef(false);
  const trailRef = useRef<Trail>([]);
  const screen = screenKey({ groupId, entryId, writing });
  const [shownScreen, setShownScreen] = useState(screen);
  const client = supabase;

  if (screen !== shownScreen) {
    setShownScreen(screen);
    // Leaving the screen that showed the result ends it.
    if (done && shownScreen === screenKey({ groupId: done.groupId })) setDone(null);
  }

  useEffect(() => {
    if (!client) return;
    let userId: string | undefined;
    const { data } = client.auth.onAuthStateChange((event, session) => {
      setUser(session?.user ?? null);
      if (!session) setChoosingPassword(false);
      if (session && !userId) setNotice("");
      if (event === "SIGNED_OUT") {
        const kept = userId && hasDraftCopies(userId) ? "書きかけの文章は、この端末に残っています。" : "";
        setNotice(signingOut.current ? "" : `ログインが切れました。もう一度ログインしてください。${kept}`);
      }
      userId = session?.user.id;
      if (event === "INITIAL_SESSION" && !session && loginIsStored()) {
        setNotice("通信できず、ログインしているか確かめられませんでした。電波のよい場所で、画面を開き直してください。");
      }
      if (event === "INITIAL_SESSION" && mailLink === "failed") {
        window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
        setNotice(session
          ? `ログインできているので、このまま使えます。${usedLink}パスワードを変えたいときは、ログアウトして「パスワードを忘れた方」から新しいメールを受け取ってください。`
          : `${usedLink}まずログインをお試しください。できないときは、登録の途中の方は「確認メールを送り直す」、パスワードを忘れた方は「パスワードを忘れた方」へ進んでください。`);
      }
    });
    return () => data.subscription.unsubscribe();
  }, [client]);

  if (!client) return <main className="preview-shell">Supabase の接続設定を確認してください。</main>;
  if (user === undefined) return (
    <div className="preview-shell">
      <header className="app-header"><span className="brand">Tsuzuria</span></header>
      <main className="app-content"><p className="screen-loading" role="status">ログイン状態を確認中…</p></main>
    </div>
  );
  if (!user) return <Login key={inviteToken} client={client} inviteToken={inviteToken} notice={notice} />;

  async function signOut(): Promise<boolean> {
    signingOut.current = true;
    try {
      const { error } = await client!.auth.signOut({ scope: "local" });
      return !error;
    } catch {
      return false;
    } finally {
      signingOut.current = false;
    }
  }

  async function finishDeletion(userId: string) {
    clearDraftCopies(userId);
    // The account is already gone, so there is nothing to undo when this request fails.
    await signOut();
    setNotice("退会しました。日記とアカウントの情報を消しました。ご利用ありがとうございました。");
  }

  return (
    <UnsavedTextProvider>
      <div className="preview-shell">
        <header className="app-header">
          <GuardedLink className="brand" href="/">Tsuzuria</GuardedLink>
          <LogoutButton userId={user.id} onSignOut={signOut} />
        </header>
        <main className="app-content">
          <div role="status">
            {notice && (
              <div className="app-notice">
                <p>{notice}</p>
                <button className="back-link" type="button" onClick={() => setNotice("")}>閉じる</button>
              </div>
            )}
          </div>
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
            <GroupMembershipForm key={JSON.stringify([user.id, inviteToken])} client={client} user={user} inviteToken={inviteToken} onCancel={clearInviteLink} onJoined={(joined, name) => setDone({ text: `「${name}」に参加しました。`, groupId: joined })} />
          ) : (
            <DiaryContent
              key={user.id + screen}
              client={client}
              user={user}
              groupId={groupId}
              entryId={entryId}
              writing={writing}
              done={done}
              onDone={setDone}
              trailRef={trailRef}
              onAccountDeleted={() => finishDeletion(user.id)}
            />
          )}
        </main>
        <SiteFooter />
      </div>
    </UnsavedTextProvider>
  );
}
