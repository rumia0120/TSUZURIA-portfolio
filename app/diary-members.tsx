import type { SupabaseClient } from "@supabase/supabase-js";
import { useState } from "react";
import { ConfirmDialog } from "./confirm-dialog";
import { Avatar } from "./diary-ui";

export type Member = {
  id: string;
  display_name: string;
  turn_position: number;
  is_me: boolean;
  is_writer: boolean;
  is_manager: boolean;
};

// Returned in writing order. Empty when the reader is not in the group.
export async function readMembers(client: SupabaseClient, groupId: string): Promise<Member[]> {
  const { data, error } = await client.rpc("read_diary_members", { target_group: groupId }).order("turn_position");
  if (error) throw error;
  return data;
}

// Who writes after this member shares, leaves or is removed. The database follows the same order.
export function writerAfter(member: Member, members: Member[]): Member | undefined {
  const others = members.filter(({ id }) => id !== member.id);
  return others.find(({ turn_position }) => turn_position > member.turn_position) ?? others[0];
}

export function MemberList({ members }: { members: Member[] }) {
  return (
    <section aria-labelledby="members-title">
      <h2 className="section-heading" id="members-title">メンバーと書く順番 <span className="count-pill">{members.length}人</span></h2>
      <ol className="member-list">
        {members.map((member) => (
          <li key={member.id}>
            <span className={`member-chip${member.is_writer ? " is-writer" : ""}`}>
              <Avatar name={member.display_name} />
              <span className="member-copy">
                <span className="member-name">{member.display_name}</span>
                {member.is_me && <span className="member-note">あなた</span>}
                {member.is_writer && <span className="member-note is-writer">今の番</span>}
              </span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

type MemberManagementProps = {
  client: SupabaseClient;
  group: { id: string; name: string };
  members: Member[];
  onRemoved: (member: Member) => void;
};

export function MemberManagement({ client, group, members, onRemoved }: MemberManagementProps) {
  const [target, setTarget] = useState<Member>();
  const others = members.filter((member) => !member.is_me);
  if (others.length === 0) return null;

  async function remove(member: Member) {
    try {
      const { error } = await client.rpc("remove_diary_member", {
        target_group: group.id,
        target_membership: member.id,
      });
      if (error?.code === "42501") return "メンバーを外せるのは、今の招待担当者だけです。画面を開き直して確かめてください。";
      if (error) throw error;
    } catch {
      return "メンバーを外せませんでした。もう一度お試しください。";
    }
    onRemoved(member);
  }

  const next = target?.is_writer ? writerAfter(target, members) : undefined;
  return (
    <section className="member-management" aria-labelledby="member-management-title">
      <h3 id="member-management-title">メンバーを外す</h3>
      <p className="muted">違う人が参加したときや、番が長く止まったときに使えます。</p>
      <ul>
        {others.map((member) => (
          <li key={member.id}>
            <Avatar name={member.display_name} />
            <span className="member-name">{member.display_name}</span>
            <button className="back-link danger-link" type="button" aria-label={`${member.display_name}さんを外す`} onClick={() => setTarget(member)}>
              外す
            </button>
          </li>
        ))}
      </ul>
      {target && (
        <ConfirmDialog
          danger
          title={`${target.display_name}さんを外しますか？`}
          confirmLabel="外す"
          pendingLabel="外しています…"
          onConfirm={() => remove(target)}
          onClose={() => setTarget(undefined)}
        >
          <p>{target.display_name}さんは「{group.name}」の日記を読めなくなります。{target.display_name}さんが共有した日記も、グループに表示されなくなり、30日たつと消えます。</p>
          {members.length <= 3
            ? <p>残りは{members.length - 1}人になります。3人そろうまで日記を渡せません。</p>
            : next && <p>番は{next.is_me ? "あなた" : `${next.display_name}さん`}に移ります。</p>}
          <p>使われていない招待リンクも、すべて使えなくなります。もう一度参加してもらうには、新しいリンクが必要です。</p>
        </ConfirmDialog>
      )}
    </section>
  );
}
