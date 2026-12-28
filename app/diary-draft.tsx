import type { SupabaseClient } from "@supabase/supabase-js";
import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "./confirm-dialog";
import type { Member } from "./diary-members";
import { readMembers, writerAfter } from "./diary-members";
import { clearDraftCopy, openDraft, readDraftCopy, writeDraftCopy } from "./draft-copy";
import { ScreenHeading } from "./screen-heading";
import { GuardedLink, useUnsavedTextGuard } from "./unsaved-text";

export type Draft = { id: string; body: string };

// RLS limits draft reads to the signed-in author.
export async function readDraft(client: SupabaseClient, groupId: string, retry = true): Promise<Draft | null> {
  const { data, error } = await client.from("diary_entries").select("id, body")
    .eq("group_id", groupId).is("shared_at", null).maybeSingle().retry(retry);
  if (error) throw error;
  return data;
}

type DiaryDraftProps = {
  client: SupabaseClient;
  userId: string;
  group: { id: string; name: string };
  draft: Draft | null;
  onShared: () => void;
};

const bodyLimit = 10_000;
const counterStart = 9_000;
const limitMessage = `1つの日記は${bodyLimit.toLocaleString("ja-JP")}文字までです。短くすると保存できます。`;
const copyTime = new Intl.DateTimeFormat("ja-JP", {
  month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Tokyo",
});

export function DiaryDraft({ client, userId, group, draft, onShared }: DiaryDraftProps) {
  const router = useRouter();
  const groupLink = `/?group=${group.id}`;
  const [opened] = useState(() => openDraft(readDraftCopy(userId, group.id), draft?.body ?? ""));
  const [body, setBody] = useState(opened.body);
  const [savedDraft, setSavedDraft] = useState(draft);
  const [restoredAt, setRestoredAt] = useState(opened.restoredAt);
  const [conflict, setConflict] = useState(opened.conflict);
  const [copyKept, setCopyKept] = useState(true);
  const [status, setStatus] = useState<"idle" | "saving" | "publishing">("idle");
  const [question, setQuestion] = useState<"share" | "discard" | "delete">();
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const requestPending = useRef(false);
  const editorActive = useRef(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const choiceTitle = useRef<HTMLHeadingElement>(null);
  const stateLine = useRef<HTMLParagraphElement>(null);
  const asked = useRef(false);
  const busy = status !== "idle";
  const savedBody = savedDraft?.body ?? "";
  const length = Array.from(body).length;
  const tooLong = length > bodyLimit;
  const hasUnsavedChanges = body !== savedBody;
  const canPublish = Boolean(savedDraft && savedDraft.body === body && body.trim());

  // While the choice is open, the copy on this device already keeps the text.
  const atStake = hasUnsavedChanges && Boolean(body.trim()) && !(conflict && copyKept);
  useUnsavedTextGuard(atStake ? (copyKept ? "kept" : "at-risk") : null);

  useEffect(() => {
    editorActive.current = true;
    return () => { editorActive.current = false; };
  }, []);

  // Answering can take away the button that had the focus. The focus then goes to what comes next.
  useEffect(() => {
    if (conflict) choiceTitle.current?.focus();
    else if (asked.current && !question && !busy && document.activeElement === document.body) {
      editor.current?.focus();
      // On a small phone, what happened to the draft would be told just below the screen.
      stateLine.current?.scrollIntoView({ block: "nearest" });
    }
    asked.current = Boolean(conflict || question);
  }, [conflict, question, busy]);

  function changeBody(next: string, base: string) {
    setBody(next);
    if (next === base || !next.trim()) clearDraftCopy(userId, group.id);
    else setCopyKept(writeDraftCopy(userId, group.id, { body: next, baseBody: base, savedAt: Date.now() }));
  }

  function returnToSavedDraft() {
    clearDraftCopy(userId, group.id);
    setBody(savedBody);
    setRestoredAt(undefined);
    setConflict(undefined);
    setNotice("書きかけを破棄しました。");
  }

  async function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestPending.current || !body.trim() || !hasUnsavedChanges || tooLong) return;

    requestPending.current = true;
    setStatus("saving");
    setNotice("");
    setErrorMessage("");
    const kept = copyKept ? "書いた文章はこの端末に残っています。" : "";
    const saveFailure = `下書きを保存できませんでした。${kept}もう一度お試しください。`;
    try {
      // Another device may have saved since this screen was opened. That text is not replaced without asking.
      const current = await readDraft(client, group.id, false);
      if (current && current.body !== savedBody && current.body !== body) {
        setSavedDraft(current);
        setConflict({ body, baseBody: savedBody, savedAt: Date.now() });
        return;
      }
      const { data, error } = await client.rpc("save_diary_draft", {
        target_group: group.id,
        draft_body: body,
      });
      if (error?.code === "42501") {
        setErrorMessage(`下書きを保存できませんでした。${kept}日記一覧で今の番を確認してください。`);
      } else if (error?.code === "22001") {
        setErrorMessage(limitMessage);
      } else if (error || typeof data !== "string") {
        setErrorMessage(saveFailure);
      } else {
        clearDraftCopy(userId, group.id);
        setSavedDraft({ id: data, body });
        setRestoredAt(undefined);
      }
    } catch {
      setErrorMessage(saveFailure);
    } finally {
      requestPending.current = false;
      setStatus("idle");
    }
  }

  async function publishDraft() {
    if (requestPending.current || !canPublish || !savedDraft) return;

    requestPending.current = true;
    setStatus("publishing");
    setErrorMessage("");
    // A lost reply looks like a failure, and the browser may send the request again after the turn has moved.
    const failure = "日記を渡せたか確認できませんでした。日記一覧で今の番と共有状況を確認してください。";
    try {
      const { data, error } = await client.rpc("publish_diary_draft", {
        target_group: group.id,
        target_draft: savedDraft.id,
        expected_body: savedDraft.body,
      });
      if (!error && typeof data === "string") {
        clearDraftCopy(userId, group.id);
        if (editorActive.current) {
          onShared();
          router.replace(groupLink);
        }
        return;
      }
      switch (error?.code) {
        case "40001":
          setSavedDraft(null);
          changeBody(body, "");
          setErrorMessage("保存済みの本文が変わりました。今の本文を保存し直してから渡してください。");
          break;
        case "P0002":
          setErrorMessage("この下書きを渡せませんでした。日記一覧で共有状況を確認してください。");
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

  async function deleteDraft() {
    if (!savedDraft) return;
    try {
      const { error } = await client.rpc("delete_diary_entry", { target_entry: savedDraft.id, is_shared: false });
      if (error?.code === "P0002") return "この下書きは見つかりませんでした。日記一覧で共有状況を確認してください。";
      if (error) throw error;
    } catch {
      return "下書きを消せませんでした。もう一度お試しください。";
    }
    clearDraftCopy(userId, group.id);
    setSavedDraft(null);
    setBody("");
    setRestoredAt(undefined);
    setErrorMessage("");
    setNotice("下書きを消しました。");
  }

  const draftState = status === "saving"
    ? "下書きを保存中…"
    : hasUnsavedChanges
      ? "未保存の変更があります。"
      : savedDraft ? "下書き保存済み" : notice;

  return (
    <>
      <GuardedLink className="back-link" href={groupLink}>← 日記一覧</GuardedLink>
      <article className="paper">
        <p className="paper-label">{group.name}</p>
        <ScreenHeading name="日記を書く" />
        {conflict ? (
          <section className="draft-choice" aria-labelledby="draft-choice-title">
            <h2 id="draft-choice-title" ref={choiceTitle} tabIndex={-1}>どちらの文章で続けますか？</h2>
            <p>この端末に残っている書きかけと、あとから保存された下書きが違います。選ばなかった方は消えます。</p>
            <h3>この端末の書きかけ（{copyTime.format(conflict.savedAt)}）</h3>
            <p className="draft-preview" tabIndex={0}>{conflict.body}</p>
            <button className="write-link draft-save" type="button" onClick={() => {
              changeBody(conflict.body, savedBody);
              setRestoredAt(conflict.savedAt);
              setConflict(undefined);
            }}>書きかけで続ける</button>
            <h3>保存されている下書き</h3>
            <p className="draft-preview" tabIndex={0}>{savedBody}</p>
            <button className="write-link draft-save" type="button" onClick={returnToSavedDraft}>下書きで続ける</button>
          </section>
        ) : (
          <form onSubmit={saveDraft}>
            {restoredAt !== undefined && (
              <div className="draft-restored" role="status">
                <p>この端末に残っていた書きかけ（{copyTime.format(restoredAt)}）を戻しました。まだ保存していません。</p>
                <button className="back-link" type="button" disabled={busy} onClick={() => setQuestion("discard")}>書きかけを破棄</button>
              </div>
            )}
            <label className="write-label" htmlFor="diary-body">本文</label>
            <textarea
              id="diary-body"
              ref={editor}
              className="paper-body write-body"
              rows={8}
              aria-describedby="write-note"
              value={body}
              readOnly={busy}
              onChange={(event) => {
                changeBody(event.target.value, savedBody);
                setNotice("");
                setErrorMessage("");
              }}
            />
            {length >= counterStart && (
              <p className="muted">{length.toLocaleString("ja-JP")} / {bodyLimit.toLocaleString("ja-JP")}文字</p>
            )}
            {tooLong && <p className="draft-error" role="alert">{limitMessage}</p>}
            <p id="write-note" className="muted">下書きは、ほかのメンバーには見えません。</p>
            <p className="draft-state" role="status" ref={stateLine}>{draftState}</p>
            {errorMessage && <p className="draft-error" role="alert">{errorMessage}</p>}
            <p id="publish-note" className="muted publish-note">
              {canPublish ? "次の画面で、読む人と次の番を確かめてから共有します。" : "本文を保存すると、グループに共有して渡せます。"}
            </p>
            <div className="draft-actions">
              <button className={`write-link${canPublish ? " draft-save" : ""}`} type="submit" disabled={!body.trim() || !hasUnsavedChanges || tooLong} aria-disabled={busy || undefined}>
                下書きを保存
              </button>
              <button
                className="write-link"
                type="button"
                aria-describedby="publish-note"
                disabled={!canPublish}
                aria-disabled={busy || undefined}
                onClick={() => { if (!busy) setQuestion("share"); }}
              >
                {status === "publishing" ? "共有しています…" : "グループに共有して渡す"}
              </button>
            </div>
            {savedDraft && (
              <button className="back-link danger-link" type="button" disabled={busy} onClick={() => setQuestion("delete")}>下書きを消す</button>
            )}
          </form>
        )}
      </article>
      {question === "share" && (
        <ShareQuestion client={client} group={group} onConfirm={publishDraft} onClose={() => setQuestion(undefined)} />
      )}
      {question === "discard" && (
        <ConfirmDialog
          danger
          title="書きかけを破棄しますか？"
          confirmLabel="破棄する"
          onConfirm={returnToSavedDraft}
          onClose={() => setQuestion(undefined)}
        >
          <p>{savedDraft ? "保存されている下書きに戻ります。" : "入力した文章は空になります。"}破棄した文章は元に戻せません。</p>
        </ConfirmDialog>
      )}
      {question === "delete" && (
        <ConfirmDialog
          danger
          title="下書きを消しますか？"
          confirmLabel="消す"
          pendingLabel="消しています…"
          onConfirm={deleteDraft}
          onClose={() => setQuestion(undefined)}
        >
          <p>保存した下書きと入力中の文章が消えます。元に戻せません。番はそのまま残ります。</p>
        </ConfirmDialog>
      )}
    </>
  );
}

type ShareQuestionProps = {
  client: SupabaseClient;
  group: DiaryDraftProps["group"];
  onConfirm: () => Promise<void>;
  onClose: () => void;
};

// Looks up the members when the writer asks to share, so that the names are the current ones.
function ShareQuestion({ client, group, onConfirm, onClose }: ShareQuestionProps) {
  const [members, setMembers] = useState<Member[]>();
  const [failed, setFailed] = useState(false);
  const me = members?.find((member) => member.is_me);
  const next = me && members && writerAfter(me, members);
  const ready = Boolean(me?.is_writer && next);

  useEffect(() => {
    let active = true;
    readMembers(client, group.id).then(
      (current) => { if (active) setMembers(current); },
      () => { if (active) setFailed(true); },
    );
    return () => { active = false; };
  }, [client, group.id]);

  const readers = (members ?? []).filter((member) => !member.is_me).map((member) => `${member.display_name}さん`);
  return (
    <ConfirmDialog
      title={`「${group.name}」に共有しますか？`}
      cancelLabel="まだ共有しない"
      confirmLabel="共有して渡す"
      pendingLabel="共有しています…"
      confirmDisabled={!ready}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <div className="confirm-text" role="status">
        {failed ? (
          <p>メンバーを確認できませんでした。閉じてから、もう一度お試しください。</p>
        ) : !members ? (
          <p>メンバーを確認中…</p>
        ) : !ready ? (
          <p>今は日記を渡せません。日記一覧で今の番とメンバーを確認してください。</p>
        ) : (
          <>
            <p>
              {readers.join(readers.length === 2 ? "と" : "、")}が読めるようになり、次は{next?.display_name}さんの番になります。
            </p>
            <p>共有したあとは書き直せません。あとから消せますが、先に読まれることがあり、番も戻りません。</p>
          </>
        )}
      </div>
    </ConfirmDialog>
  );
}
