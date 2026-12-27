import type { Metadata } from "next";
import { LegalPage } from "../legal-page";
import { operator, SupportMail } from "../site-footer";

export const metadata: Metadata = { title: "プライバシーポリシー | TSUZURIA" };

const companies = [
  { name: "Supabase", href: "https://supabase.com/privacy" },
  { name: "Vercel", href: "https://vercel.com/legal/privacy-notice" },
  { name: "Resend", href: "https://resend.com/legal/privacy-policy" },
  { name: "Cloudflare", href: "https://www.cloudflare.com/privacypolicy/" },
  { name: "Google", href: "https://policies.google.com/privacy?hl=ja" },
  { name: "Anthropic", href: "https://www.anthropic.com/legal/privacy" },
  { name: "OpenAI", href: "https://openai.com/ja-JP/policies/row-privacy-policy/" },
];

export default function Privacy() {
  return (
    <LegalPage title="プライバシーポリシー" other={{ href: "/terms", title: "利用規約" }}>
      <p>TSUZURIA が、あなたの情報をどう扱うかを説明します。</p>

      <h2>1. 運営者と連絡先</h2>
      <p>運営者は {operator}（個人）です。連絡先は <SupportMail /> です。運営者の氏名と住所は、情報をお預かりしているご本人から請求があれば、本人かどうかを確かめたうえで、遅滞なくお答えします。</p>

      <h2>2. 集める情報</h2>
      <ul>
        <li><strong>登録のとき：</strong>メールアドレス、パスワード。パスワードは元に戻せない形に変えて保存するので、運営者にも読めません。</li>
        <li><strong>使うとき：</strong>表示名、日記と下書き、リアクション、グループの名前、参加と退出の日時、書く順番、招待リンクを使った記録、メール通知の設定。</li>
        <li><strong>自動で残るもの：</strong>IPアドレス、ブラウザの種類、アクセスした日時、確認メールなどを送った記録。</li>
        <li><strong>お問い合わせのとき：</strong>メールアドレスと、メールに書かれた内容。</li>
      </ul>
      <p>ログインの状態と書きかけの文章は、使っているブラウザの中にも保存します。広告やアクセス解析のための道具は入れていません。</p>

      <h2>3. 使う目的</h2>
      <ul>
        <li>ログインと、日記を交換する機能を提供するため。</li>
        <li>登録の確認、パスワードの再設定、大切なお知らせのメールを送るため。</li>
        <li>お問い合わせに答えるため。</li>
        <li>不具合を直し、不正な利用を防ぐため。</li>
        <li>日記が回った回数などを数えて、アプリを良くするため。このために日記の中身は読みません。</li>
      </ul>
      <p>日記の中身を、広告や生成AIの学習には使いません。</p>

      <h2>4. 日記を読める人</h2>
      <ul>
        <li><strong>下書き：</strong>ほかのメンバーには見えません。</li>
        <li><strong>共有した日記：</strong>共有したときに同じグループにいて、今も参加しているメンバーが読めます。</li>
        <li><strong>メールアドレス：</strong>ほかのメンバーには見えません。</li>
      </ul>
      <h3 id="operator-access">運営者が見る場合</h3>
      <p>運営者は、仕組みの上では日記と下書きを読むことができます。ただし、次の場合を除いて読みません。</p>
      <ul>
        <li>書いた本人から頼まれたとき。</li>
        <li>いやがらせなどの知らせを受け、確かめる必要があるとき。</li>
        <li>重大な不具合や情報漏れに対応するため、ほかに方法がないとき。</li>
        <li>法律にもとづいて求められたとき。</li>
      </ul>
      <p>どの場合も、読むのは運営者本人です。運営に使うAIには、アプリの日記と下書きを読ませません。</p>

      <h2 id="overseas">5. ほかの会社に預ける情報</h2>
      <p>アプリの運営のために、次の会社のサービスを使っています。どれも国外の会社です。登録のときに、国外の会社へ情報を預けることにも同意をお願いしています。</p>
      <ul>
        <li><strong>Supabase（シンガポール）：</strong>アカウント、日記など、アプリのデータすべて。データベースは東京にあります。</li>
        <li><strong>Vercel（米国）：</strong>画面を表示するときのアクセスの記録。日記の中身は通りません。</li>
        <li><strong>Resend（米国）：</strong>確認メールや、お問い合わせへの返事の宛先と内容。</li>
        <li><strong>Cloudflare、Google（米国）：</strong>お問い合わせのメール。</li>
        <li><strong>Anthropic、OpenAI（米国）：</strong>運営の作業に使うAI「Claude」と「Codex」の会社です。お問い合わせのメールと、不具合を調べるのに必要な情報（メールアドレス、表示名、グループの名前、使った日時など）を渡すことがあります。アプリの日記と下書きは渡しません。渡した情報は、AIの学習に使わせない設定にします。</li>
      </ul>
      <p>お問い合わせのメールは、返事を書くためにAIが読むことがあります。AIに読まれたくない内容は、中身を書かずに、そのことだけ知らせてください。</p>
      <h3>国外の決まりと、各社の取り組み</h3>
      <p>シンガポールには、民間の会社を広く対象にした個人情報保護の法律があります。米国には、そのような国全体の法律はなく、州や分野ごとの法律があります。くわしくは、個人情報保護委員会の<a href="https://www.ppc.go.jp/enforcement/infoprovision/laws/offshore_report_singapore/" target="_blank" rel="noreferrer">シンガポールの調査</a>と<a href="https://www.ppc.go.jp/enforcement/infoprovision/laws/offshore_report_america/" target="_blank" rel="noreferrer">米国の調査</a>を見てください。</p>
      <p>Supabase のデータベースのほかは、米国などのサーバーで扱われます。各社が情報を守るためにしていることは、次のページにあります。</p>
      <ul>
        {companies.map(({ name, href }) => <li key={name}><a href={href} target="_blank" rel="noreferrer">{name}</a></li>)}
      </ul>
      <p>このほかは、法律で認められた場合を除いて、本人の同意なくほかの人や会社に渡しません。</p>

      <h2 id="retention">6. 保存する期間</h2>
      <ul>
        <li><strong>日記、下書き、リアクション：</strong>あなたが消すか、退会するまで。</li>
        <li><strong>退出したグループの日記、下書き、リアクション、参加と招待の記録：</strong>退出から30日。その後、1日1回の処理で消します。メンバーから外された場合も同じです。</li>
        <li><strong>アカウントの情報：</strong>退会するまで。</li>
        <li><strong>ログインしたときのIPアドレスとブラウザの種類：</strong>ログアウトするか、退会するまで。</li>
        <li><strong>確認メールなどを送った記録：</strong>送信から30日。</li>
        <li><strong>アクセスの記録：</strong>預け先の会社が決めた期間。</li>
        <li><strong>お問い合わせのメールと、それを扱ったAIとの会話：</strong>対応が終わってから1年。</li>
        <li><strong>アプリの提供を終えたとき：</strong>アプリのデータを、終わった日から30日以内に消します。</li>
      </ul>
      <p>故障に備えて、データの控えを取ることがあります。控えに入っている情報は、控えを消すまで残ります。控えは取ってから30日以内に消します。</p>

      <h2>7. 見る、直す、消す</h2>
      <ul>
        <li>表示名の変更、日記を消すこと、退会は、アプリの中でできます。</li>
        <li>自分の情報を知りたい、直したい、使うのをやめてほしいといった請求は、登録したメールアドレスから <SupportMail /> へ送ってください。本人かどうかを確かめたうえで、法律に従って対応します。手数料はかかりません。</li>
        <li>退出やメンバーから外されたあとでも、30日以内なら、自分が書いた日記の写しを渡せます。</li>
      </ul>

      <h2>8. 安全のためにしていること</h2>
      <ul>
        <li>通信を暗号化しています。</li>
        <li>日記を読めるのは同じグループのメンバーだけになるように、データベースで制限しています。</li>
        <li>データを管理する画面や接続を使えるのは、運営者と、運営者が動かすAIだけです。</li>
        <li>運営に使うAIには、日記と下書きを読まない決まりを設けています。Claude には、読む命令を止める設定も入れています。</li>
        <li>情報が漏れたときは、法律に従って、本人と個人情報保護委員会に知らせます。</li>
      </ul>

      <h2>9. 18歳未満の方</h2>
      <p>13歳以上の方が使えます。18歳未満の方は、保護者の同意を得てから登録してください。保護者の方からの、お子さんの情報についてのお問い合わせも受け付けます。</p>

      <h2>10. 変更</h2>
      <p>この内容を変えるときは、アプリかメールで知らせます。集める情報や使う目的を大きく変えるときは、前もって知らせ、必要な場合はあらためて同意をお願いします。</p>
    </LegalPage>
  );
}
