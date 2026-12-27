# TSUZURIA の開発ルール

- プロダクトの目的、MVPの範囲、未決事項は [docs/concept.md](docs/concept.md) を参照する。
- 技術スタックの第一候補は Next.js、TypeScript、Supabase、Tailwind CSS。採用を判断するときは、MVPへの適合性と就職活動で設計・実装を説明できるかを考慮し、重要な前提が不明なら質問する。
- 細かく元に戻しやすい実装判断はエージェントに任せる。仕様にない大きな変更は、着手前に理由と影響を示して質問する。
- APIキー、認証情報、実値入りの `.env`、利用者の日記や招待情報は Git に追加せず、GitHub にプッシュしない。
- 本番の日記と下書きの本文は読まない。件数などの集計だけを行い、本文の確認が必要なときは運営者に任せる。
- コミットは目的ごとに小さくまとめ、コミット前に差分を確認する。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
