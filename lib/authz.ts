/**
 * 権限の唯一の判定場所（docs/spec.md §3）。
 * 画面で項目を隠すのは見た目だけ。保存・取得は必ずサーバ側で assertCan / can を通す。
 *
 * 使い方:
 *   can(actor, "project.view", { shokuseiId, isPrivate, memberIds })      → boolean
 *   assertCan(actor, "master.edit", null)                                  → 拒否なら 403（forbidden()）
 *
 * 新しい操作を足すときは Resources に 1 行足し、RULES に判定を 1 つ足す（型で漏れが分かる）。
 */
import { forbidden } from "next/navigation";
import type { MemberRole } from "@/db/schema";
import type { EffectiveRole, ViewMode } from "@/lib/view-mode";

/** 現在ログインしているメンバー（lib/session.ts の getActor が作る）。 */
export type Actor = {
  id: number;
  name: string;
  /** 判定に使う役割。管理者が「管理者として見る」にしているときだけ "admin"（lib/view-mode.ts）。 */
  role: EffectiveRole;
  /** 実務の役割（members.role）。 */
  baseRole: MemberRole;
  /** 管理者か（members.is_admin）。true の人だけ見え方を切り替えられる。 */
  isAdmin: boolean;
  /**
   * 代表か（members.is_owner）。評価面談のために全員の人のページ（報酬・指標・360度評価・上長メモ・ダッシュボード）を見られる。
   * 見るだけで、書く・承認する・マスタを変える操作には効かない。無い = 代表ではない。
   */
  isOwner?: boolean;
  /** 役割がメンバーでもプロジェクトを作れる（members.can_create_project）。作る以外の権限は変わらない。無い = 作れない。 */
  canCreateProject?: boolean;
  /** 労務・総務（members.is_backoffice）：入退社（/onoff）・アカウント・貸与物を扱える。代表の見え方では false。無い = 扱えない。 */
  isBackoffice?: boolean;
  /**
   * 外部の人（members.is_external：外部コンサル・派遣・業務委託）。true なら RULES を使わず EXTERNAL_RULES だけで判定する
   * （書いていない操作はすべて拒否）。役割はメンバー・職制と部下なし。無い = 社員。
   */
  isExternal?: boolean;
  /** 外部の人が見てよい職制DB（external_access）。社員では使わない。 */
  externalShokuseiIds?: ReadonlySet<number>;
  /** 外部の人が見てよい会社DB（external_access）。社員では使わない。 */
  externalCompanyIds?: ReadonlySet<number>;
  /** 管理者が選んでいる見え方（lib/view-mode.ts）。選んでいなければ null。画面の切り替えの表示にだけ使い、判定には使わない。 */
  viewMode?: ViewMode | null;
  primaryShokuseiId: number | null;
  /** 自職制 = primary_shokusei_id ＋ member_shokusei（兼務）。 */
  shokuseiIds: ReadonlySet<number>;
  /** 部下（members.lead_member_id が自分のメンバー）。 */
  subordinateIds: ReadonlySet<number>;
};

/** プロジェクト系の判定に渡す最小の形。 */
export type ProjectRef = {
  shokuseiId: number;
  isPrivate: boolean;
  /** project_members のメンバー id（主と自職制のタスクの担当。参加＝編集できる人。決まりは lib/projects/members.ts）。 */
  memberIds: readonly number[];
  /** このプロジェクトのタスクの担当者 id（受けたオーダーの担当など）。member でも閲覧はできる（ログを付けるため）。 */
  taskAssigneeIds: readonly number[];
  /** このプロジェクトで他職制から仕事を受けている職制（再依頼の受け手も含む）。受け手の職制長・上長は閲覧できる（オーダーを回すため）。 */
  orderReceiverShokuseiIds: readonly number[];
};

/** 台帳・ログ承認で「誰の分か」を表す最小の形。 */
export type MemberRef = {
  memberId: number;
  /** 対象メンバーの職制集合（primary ＋ 兼務）。 */
  shokuseiIds: readonly number[];
  leadMemberId: number | null;
  /** 対象メンバーの実務の役割（職制長が見るのは上長の分。lib/authz の coversMember）。 */
  role: MemberRole;
  /**
   * 上長ラインを上にたどった人（直属の上長 → その上長 → …）。職制長の「部下」（直属と、部下の上長の下の人）の判定に使う。
   * 無ければ直属の上長だけで判定する（狭い方に倒す）。
   */
  upperLeadIds?: readonly number[];
};

/** 会社DB の判定に渡す形（lib/sheets/queries.ts の companyDbRef が作る）。 */
export type CompanyDbRef = { companyId: number; viewerShokuseiIds: readonly number[] };

/** 操作ごとの resource の型。null は対象を取らない操作。 */
export type Resources = {
  /** /admin を開く（chief は閲覧のみ）。 */
  "master.view": null;
  /** マスタ編集（期・職制・単価・会社・予算・比率・担当表・メンバー）。 */
  "master.edit": null;
  /** プロジェクト作成。作成先の職制。 */
  "project.create": { shokuseiId: number };
  /** プロジェクトのプロパティ編集。 */
  "project.editProps": ProjectRef;
  /** プロジェクトの KGI・測る時期・KGI の結果の編集。プロパティを直せる人に加えて、主。 */
  "project.editKgi": { shokuseiId: number; ownerMemberId: number | null };
  /** プロジェクトのアーカイブ。 */
  "project.archive": ProjectRef;
  /** アーカイブしたプロジェクトの削除。管理者と、その職制の職制長（lib/archive-delete.ts）。 */
  "project.delete": { shokuseiId: number };
  /**
   * アーカイブしたマスタ（職制・会社・ブランド・メンバー・タレントの指標）の削除。職制長と管理者。
   * アーカイブしていないもの・ログなどで使われているものは消せない（lib/archive-delete.ts）。
   */
  "archive.delete": null;
  /** プロジェクト本文・タスク・議事録の編集。 */
  "project.editContent": ProjectRef;
  /** プロジェクト閲覧。 */
  "project.view": ProjectRef;
  /** ログ入力（自分の分だけ）。 */
  "log.write": { memberId: number };
  /** ログ承認。log の職制と、ログを書いたメンバー。 */
  /**
   * authorPrimaryShokuseiId：書いた人の主な職制。兼務先の職制として書いた行（logShokuseiId ≠ 主な職制）は、
   * 上長ラインではなく、その兼務先の職制長が承認する（兼務先の仕事の中身を見られるのはその職制の長のため）。
   */
  "log.approve": { logShokuseiId: number; author: MemberRef; authorPrimaryShokuseiId: number | null };
  /** 自分のログを承認なしで実績に入れる（書いた時点で本人の承認済み）。職制長（実務の役割）だけ。上に承認する人がいないため。 */
  "log.selfApprove": { memberId: number };
  /** 台帳（工数・コスト）閲覧。対象メンバー。人ごとの円を出すかは cost.viewByMember で別に判定する。 */
  "ledger.view": MemberRef;
  /**
   * 合計の円（実際の給与の時給で数えた人件費の、プロジェクト・職制の合計）を見る。
   * プロジェクトならその職制とプロジェクトの主、職制 PL なら職制だけ（ownerMemberId = null）。
   */
  "cost.viewTotal": { shokuseiId: number; ownerMemberId: number | null };
  /** 人ごとの円（その人のログのコスト）を見る。給与が透けるので管理者と本人だけ。 */
  "cost.viewByMember": { memberId: number };
  /**
   * 一人にかかっている金額の合計（月収・手当・法定福利費・個人のツール・確定拠出と共通のツール・PL に入らないアカウント）。
   * 管理者と、その人の主な職制に入っている職制長（兼務を含む）だけ。この権限がある人は自分の分も見る。上長・メンバー・代表の見え方には出さない。
   * 「人ごとの円は本人と管理者だけ」の例外で、職制長が職制の人にかかるお金を見て判断するため。
   */
  "cost.viewPersonTotal": { memberId: number; primaryShokuseiId: number | null };
  /** 全職制 PL の要約（予算・社内売上・利益・財布の残り・目標との差）と、職制どうしの依頼の流れ（合計額）。 */
  "pl.viewSummary": null;
  /** 職制 PL の明細（行ごと・会社別の内訳・約束済み）。 */
  "pl.view": { shokuseiId: number };
  /** PL の「目標を確定」（plan_snapshots への保存・上書き）。 */
  "pl.confirmPlan": { shokuseiId: number };
  /**
   * 代行（プロジェクトのテンプレート）の率と、給与の負担をするメンバーを見る・決める（作るときのテンプレート・率の行の追加と削除）。
   * 率は会社の売上・人の給与を推し量れるので、管理者とその職制の職制長だけ。職制はプロジェクトの職制。
   */
  "agency.manage": { shokuseiId: number };
  /** 社外支出の登録。 */
  "expense.create": { shokuseiId: number };
  /** タスクの検収（accepted_at）。依頼元職制 = プロジェクトの職制（再依頼は親タスクの受け手。lib/pl/orders.ts の requesterOf）。 */
  "task.accept": { requesterShokuseiId: number };
  /**
   * 受けたオーダー（他職制のプロジェクトにある、受け手が自職制のタスク）の進行を更新する
   * （担当・期間・状態・見込み時間）。中身（タイトル・KPI・判定）と金額・検収は依頼元が持つ。
   * 受けたオーダーの一部を別の職制に頼み直す（再依頼）のも、再依頼の中身・金額を持つのもこの人たち（再依頼の依頼元になる）。
   */
  "task.workReceived": { receiverShokuseiId: number; assigneeMemberId: number | null };
  /** 受けたオーダーに、受け手の職制のメンバー（個人）を割り振る。受け手の職制長と管理者だけ（頼む側は職制に頼み、人は選ばない）。 */
  "task.assignReceived": { receiverShokuseiId: number };
  /**
   * 頼まれたオーダーに返事をする（「受ける」・「相談する」。lib/order-response.ts）。受け手の職制の職制長・上長と管理者。
   * 受けると、その職制が仕事の持ち主になる。担当（個人）を決めるのは task.assignReceived のまま。
   */
  "task.respondOrder": { receiverShokuseiId: number };
  /**
   * プロジェクトを職制に提案する（project_proposals）。その職制にいて（主な職制・兼務）、プロジェクトを作れない人だけ
   * （作れる人は自分で作る）。管理者として見ている管理者・代表は出さない。
   */
  "proposal.create": { shokuseiId: number };
  /** 提案に返事をする（「始める」＝プロジェクトを作る／「見送る」）。その職制の職制長・上長と管理者。 */
  "proposal.decide": { shokuseiId: number };
  /** 提案を見る。出した本人と、返事をする人（proposal.decide）だけ（決まる前の案なので職制の全員には出さない）。 */
  "proposal.view": { shokuseiId: number; proposedBy: number };
  /** 返事待ちの提案を直す・取り下げる。出した本人だけ（返事待ちかは保存処理で確かめる）。 */
  "proposal.editOwn": { proposedBy: number };
  /** タレントの基本情報（名前・職制・入社日・MBTI）。対象メンバー。 */
  "talent.viewBasic": MemberRef;
  /** その人の現グレードを見る。本人と、メンバーでない人（上長・職制長・管理者）。メンバーは他の人のグレードを見ない。 */
  "talent.viewGrade": { memberId: number };
  /** タレントの詳細（報酬・昇降格の履歴・360・本人と上長ラインの指標）。本人と上長ライン（職制長は自職制の全員）。 */
  "talent.viewDetail": MemberRef;
  /** 月収・年収・ボーナスとその履歴。管理者・本人・職制長（部下だけ）。上長は見ない。 */
  "talent.viewCompensation": MemberRef;
  /** 上長メモ（と上長ラインだけの指標）を見る。上長ラインと管理者。本人は管理者でも見ない。 */
  "talent.viewLeadNotes": MemberRef;
  /** 上長メモを書く。見られる人と同じ。 */
  "talent.writeLeadNote": MemberRef;
  /** 上長メモを直す・消す。書いた本人か管理者（どちらもメモを見られること）。 */
  "talent.editLeadNote": { about: MemberRef; authorId: number };
  /** タレントの入力（入社日・生年月日・MBTI・グレード・報酬・指標の値と定義・CSV 取り込み）。 */
  "talent.edit": null;
  /** 個人インフラ（手当＝確定拠出・家賃補助・交通費と、人ごとのツール）の入力。本人と管理者だけ（上長・職制長も他人のは入れない）。 */
  "talent.editInfra": { memberId: number };
  /** 360度評価の割り当てに答える・提出する。評価者本人だけ（管理者も他人の分は答えない）。 */
  "r360.answer": { raterId: number };
  /** 360度評価の結果（点数だけ：自己評価・他者の平均・区分）。talent.viewDetail と同じ人（本人＋talentNumbersCover）。回答中の期は本人だけ（画面側で締めたかを見る）。 */
  "r360.viewResult": MemberRef;
  /** 360度評価の期の運用（作る・開く・締める・review_360 への反映）。talent.edit と同じ（管理者として見ている管理者）。 */
  "r360.admin": null;
  /** 目標シートを見る。talent.viewDetail と同じ人（本人・代表・talentNumbersCover）。 */
  "goal.view": MemberRef;
  /** 目標シートの本人が書く項目。本人だけ（代表は書かない）。 */
  "goal.editSelf": MemberRef;
  /** 目標シートの上長が書く項目（上長コメント・直属上司評価・上司不在）。上長ライン（本人を除く、見られる相手だけ）と、管理者として見ている管理者。 */
  "goal.editLead": MemberRef;
  /** 目標シートの経営評価（上長会で議論して決める）の項目。管理者として見ている管理者だけ。 */
  "goal.editMgmt": null;
  /** 目標シートの期を締める・締めを外す。管理者として見ている管理者だけ（代表は見るだけ）。 */
  "goal.closePeriod": null;
  /** 目標シートの一覧（上長会）の CSV。管理者として見ている管理者と代表。円の列は行ごとに talent.viewCompensation で出し分ける。 */
  "goal.exportCsv": null;
  /**
   * 会社DB（/company/[id]。会社のタスク表スプレッドシートの写し）を見る。
   * 読み取り専用で、書く操作は無い（直すのはスプレッドシート）。companyId はその会社、null は「会社DB という機能」（会社を問わない）。
   * viewerShokuseiIds はその会社DB を見られる職制（companies.db_viewer_shokusei_ids）。空ならログインしている社員は全員（代表も）。
   * 外部の人は external_access で指定した会社だけ（null は拒否）。
   */
  "company.view": CompanyDbRef | null;
  /**
   * 会社DB のプロジェクトを職制DB で「受ける」（仮想プロジェクトを作ってつなぐ。spec §11「職制DB とつなぐ」）。
   * shokuseiId は会社DB のそのプロジェクトの職制（スプレッドシートの「職制」が一致した職制）。その職制の職制長と、管理者として見ている管理者。
   * 上長・メンバー・代表・外部の人は受けない（会社の計画を職制の仕事にするかの判断なので）。
   */
  "company.linkProject": { shokuseiId: number };
  /**
   * 組織図（/org。スプレッドシート「組織図」の写し）を見る。ログインしている社員は全員（代表も）。
   * 読み取り専用。読み込み元の設定と読み直しはマスタの編集（master.edit）。
   */
  "org.view": null;
  /**
   * 入退社（/onoff）の画面を見る・社員／アカウント／貸与物／案件の追加と変更・手順のチェック・CSV。
   * 管理者（管理者として見ている管理者）と「労務・総務」の印のあるメンバー。代表は印があっても使えない（見るだけの人なので）。
   */
  "onoff.use": null;
  /** 入退社の手順ひな形・担当区分と担当者・現場フォームのリンクの管理。管理者として見ている管理者だけ。 */
  "onoff.admin": null;
  /**
   * 入退社の手順から職制ハブのメンバーを作る（基本の人だけ：役割メンバー・管理者でない）・アーカイブする（管理者・代表・部下のいる人は除く）。
   * onoff.use と同じ人。役割・管理者・代表・タレントの値は管理 → メンバーだけ。
   */
  "onoff.registerMember": null;
};

export type Action = keyof Resources;

type Rule<A extends Action> = (actor: Actor, resource: Resources[A]) => boolean;

const inOwnShokusei = (actor: Actor, shokuseiId: number) => actor.shokuseiIds.has(shokuseiId);
/** 代表（見るだけ）。書く操作の判定には使わない。 */
const isOwner = (actor: Actor) => actor.isOwner === true;
const isParticipant = (actor: Actor, p: ProjectRef) => p.memberIds.includes(actor.id);
const isTaskAssignee = (actor: Actor, p: ProjectRef) => p.taskAssigneeIds.includes(actor.id);
/** 外部の人（EXTERNAL_RULES だけで判定する人）。 */
export const isExternalActor = (actor: Actor) => actor.isExternal === true;

/**
 * 職制長が台帳を見て・ログを承認する相手：自職制の上長。「直属の上長が見る」を上にのばしたもので、メンバー全員の台帳までは見ない。
 * 上長がいない人と、職制長が上長を兼ねている人は職制長が見る（design.md §8-8）。
 */
/** 兼務先の職制として書いたログか（主な職制が無い人は上長ラインのまま）。 */
const isCrossShokuseiLog = (r: { logShokuseiId: number; authorPrimaryShokuseiId: number | null }) =>
  r.authorPrimaryShokuseiId !== null && r.logShokuseiId !== r.authorPrimaryShokuseiId;

const chiefCovers = (a: Actor, r: MemberRef) =>
  r.shokuseiIds.some((id) => inOwnShokusei(a, id)) && (r.role === "lead" || r.leadMemberId === null || r.leadMemberId === a.id);

/**
 * 台帳の範囲：本人と、その人の台帳を見る人（管理者として見ている管理者・職制長（chiefCovers）・上長）。
 */
const ledgerLineCovers = (a: Actor, r: MemberRef): boolean => {
  switch (a.role) {
    case "admin":
      return true;
    case "chief":
      return chiefCovers(a, r);
    case "lead":
      return r.leadMemberId === a.id;
    case "member":
      return false;
  }
};

/**
 * タレントの上長ライン（本人は含まない）：管理者として見ている管理者・上長・職制長。
 * 台帳と違い、職制長は自職制の全員（上長のいる人も含む。ほかの職制長は除く）を見る。
 * 人を見る線は「上長 → 職制長」と上にたどれるべきで、上長がいるメンバーの事実（遅刻・会議の様子）も職制長に届くようにするため。
 */
const talentLineCovers = (a: Actor, r: MemberRef): boolean => {
  switch (a.role) {
    case "admin":
      return true;
    case "chief":
      return r.role !== "chief" && r.shokuseiIds.some((id) => inOwnShokusei(a, id));
    case "lead":
      return r.leadMemberId === a.id;
    case "member":
      return false;
  }
};

/** 職制長の部下＝上長ラインをたどると職制長に行き着く人（直属と、部下の上長の下の人）。 */
const isUnderChief = (a: Actor, r: MemberRef): boolean =>
  r.memberId !== a.id && (r.upperLeadIds ?? (r.leadMemberId === null ? [] : [r.leadMemberId])).includes(a.id);

/**
 * メンバーの数値（グレードの履歴・360・line の指標）：管理者・上長・職制長（部下だけ）。
 * 職制長が職制の全員ではなく部下だけを見るのは、数値は人を評価する線の上だけに出すため。上長メモは talentLineCovers のまま。
 */
const talentNumbersCover = (a: Actor, r: MemberRef): boolean => {
  switch (a.role) {
    case "admin":
      return true;
    case "chief":
      return isUnderChief(a, r);
    case "lead":
      return r.leadMemberId === a.id;
    case "member":
      return false;
  }
};

/** spec §3 の表そのもの。行 = Action、列 = role。 */
export const RULES: { [A in Action]: Rule<A> } = {
  "master.view": (a) => a.role === "admin" || a.role === "chief",
  "master.edit": (a) => a.role === "admin",

  // メンバーは管理者が許可した人だけ。見る範囲はメンバーのまま（作ったプロジェクトに参加するのは、主かタスクの担当のとき。lib/projects/members.ts）
  "project.create": (a, r) =>
    a.role === "admin" ||
    ((a.role === "chief" || a.role === "lead" || (a.role === "member" && a.canCreateProject === true)) &&
      inOwnShokusei(a, r.shokuseiId)),
  // 作れるメンバーは、自職制で参加している（主かタスクの担当）プロジェクトのプロパティも直せる。
  // アーカイブ・削除は職制長・上長のまま
  "project.editProps": (a, r) =>
    a.role === "admin" ||
    ((a.role === "chief" || a.role === "lead") && inOwnShokusei(a, r.shokuseiId)) ||
    (a.role === "member" && a.canCreateProject === true && inOwnShokusei(a, r.shokuseiId) && isParticipant(a, r)),
  // KGI を持つ主（職制長・上長でなくても）は、自分のプロジェクトの KGI と結果を直せる（design.md §6-1）
  "project.editKgi": (a, r) =>
    a.role === "admin" ||
    ((a.role === "chief" || a.role === "lead") && inOwnShokusei(a, r.shokuseiId)) ||
    (r.ownerMemberId !== null && r.ownerMemberId === a.id),
  "project.archive": (a, r) =>
    a.role === "admin" || ((a.role === "chief" || a.role === "lead") && inOwnShokusei(a, r.shokuseiId)),

  // 削除は戻せないので、アーカイブ（上長もできる）より狭く、職制長と管理者だけ
  "project.delete": (a, r) => a.role === "admin" || (a.role === "chief" && inOwnShokusei(a, r.shokuseiId)),
  "archive.delete": (a) => a.role === "admin" || a.role === "chief",

  "project.editContent": (a, r) => {
    switch (a.role) {
      case "admin":
        return true;
      case "chief":
      case "lead":
        // 自職制は全部。他職制のプロジェクトもアサインされていれば編集できる（アサイン＝編集はどの役割でも同じ）
        return inOwnShokusei(a, r.shokuseiId) || isParticipant(a, r);
      case "member":
        return isParticipant(a, r);
    }
  },

  "project.view": (a, r) => {
    if (isOwner(a)) return true; // 代表は見るだけ（人のページのダッシュボードからプロジェクトを開くため）
    switch (a.role) {
      case "admin":
        return true;
      case "chief":
      case "lead":
        // 自職制のプロジェクトは非公開も含めて全部。他職制はアサイン（参加・タスク担当）されたものと、自職制がオーダーを受けているもの
        return (
          inOwnShokusei(a, r.shokuseiId) ||
          isParticipant(a, r) ||
          isTaskAssignee(a, r) ||
          r.orderReceiverShokuseiIds.some((id) => inOwnShokusei(a, id))
        );
      case "member":
        // メンバーは「アサインされたプロジェクト（＝編集できる）」と「在籍する職制の公開プロジェクト（閲覧だけ）」だけ。
        // タスクの担当になっているプロジェクトも閲覧はできる（他職制から受けたオーダーにログを付けるため）
        return isParticipant(a, r) || isTaskAssignee(a, r) || (!r.isPrivate && inOwnShokusei(a, r.shokuseiId));
    }
  },

  "log.write": (a, r) => a.id === r.memberId,

  "log.selfApprove": (a, r) => a.id === r.memberId && a.baseRole === "chief",
  "log.approve": (a, r) => {
    switch (a.role) {
      case "admin":
        return true;
      case "chief":
        return inOwnShokusei(a, r.logShokuseiId) && (isCrossShokuseiLog(r) || chiefCovers(a, r.author));
      case "lead":
        return !isCrossShokuseiLog(r) && r.author.leadMemberId === a.id;
      case "member":
        return false;
    }
  },

  // 自分の台帳は全 role が見られる。他の人の分は台帳の範囲
  "ledger.view": (a, r) => a.id === r.memberId || isOwner(a) || ledgerLineCovers(a, r),

  // 合計の円は管理者・その職制の職制長と上長・プロジェクトの主。メンバーは時間だけを見る
  "cost.viewTotal": (a, r) =>
    a.role === "admin" ||
    ((a.role === "chief" || a.role === "lead") && inOwnShokusei(a, r.shokuseiId)) ||
    (r.ownerMemberId !== null && r.ownerMemberId === a.id),
  // 人ごとの円は給与が透けるので、管理者（管理者として見ているとき）と本人だけ。上長・職制長にも出さない
  "cost.viewByMember": (a, r) => a.role === "admin" || isOwner(a) || a.id === r.memberId,
  // 一人にかかっている金額は管理者と、その人の主な職制に入っている職制長（兼務で入っている職制長も）だけ。自分の分も同じ条件で見る。代表の見え方には出さない
  "cost.viewPersonTotal": (a, r) =>
    !isOwner(a) &&
    (a.role === "admin" || (a.role === "chief" && r.primaryShokuseiId !== null && inOwnShokusei(a, r.primaryShokuseiId))),

  // 閲覧は自職制の全員（職制長・上長・メンバー）。計画の確定と社外支出の登録は職制長まで
  // 要約は全員（頼む側が値段と相手の余裕を見て選べるように。支える職制の仕事が売上として見えることも公平さにつながる）
  "pl.viewSummary": () => true,
  // 明細は自職制の全員（メンバーも「自分が動かせる行」を選ぶため。design.md §8-2）
  "pl.view": (a, r) => a.role === "admin" || inOwnShokusei(a, r.shokuseiId),
  "pl.confirmPlan": (a, r) => a.role === "admin" || (a.role === "chief" && inOwnShokusei(a, r.shokuseiId)),
  // 率は会社の売上の実績・人の給与と掛けて代行売上になるので、会社の売上を見られる職制長（自職制）と管理者だけ。上長・メンバーには出さない
  "agency.manage": (a, r) => a.role === "admin" || (a.role === "chief" && inOwnShokusei(a, r.shokuseiId)),
  "expense.create": (a, r) =>
    a.role === "admin" || (a.role === "chief" && inOwnShokusei(a, r.shokuseiId)),

  "task.workReceived": (a, r) =>
    a.role === "admin" ||
    ((a.role === "chief" || a.role === "lead") && inOwnShokusei(a, r.receiverShokuseiId)) ||
    (r.assigneeMemberId === a.id && inOwnShokusei(a, r.receiverShokuseiId)),

  "task.assignReceived": (a, r) => a.role === "admin" || (a.role === "chief" && inOwnShokusei(a, r.receiverShokuseiId)),
  "task.respondOrder": (a, r) =>
    a.role === "admin" || ((a.role === "chief" || a.role === "lead") && inOwnShokusei(a, r.receiverShokuseiId)),

  // 提案は、プロジェクトを作れない人が上の人に「始めたい」を出すためのもの。作れる人（管理者・職制長・上長・印のあるメンバー）は自分で作る
  "proposal.create": (a, r) => !isOwner(a) && inOwnShokusei(a, r.shokuseiId) && !can(a, "project.create", r),
  "proposal.decide": (a, r) =>
    !isOwner(a) && (a.role === "admin" || ((a.role === "chief" || a.role === "lead") && inOwnShokusei(a, r.shokuseiId))),
  "proposal.view": (a, r) => a.id === r.proposedBy || can(a, "proposal.decide", { shokuseiId: r.shokuseiId }),
  "proposal.editOwn": (a, r) => !isOwner(a) && a.id === r.proposedBy,
  "task.accept": (a, r) =>
    a.role === "admin" ||
    ((a.role === "chief" || a.role === "lead") && inOwnShokusei(a, r.requesterShokuseiId)),

  // タレント。AUTH_MODE=open では基本情報以外を閉じる（lib/talent/access-rules.ts が重ねる）
  "talent.viewBasic": () => true,
  "talent.viewGrade": (a, r) => a.id === r.memberId || isOwner(a) || a.role !== "member",
  "talent.viewDetail": (a, r) => a.id === r.memberId || isOwner(a) || talentNumbersCover(a, r),
  "talent.viewCompensation": (a, r) => a.id === r.memberId || isOwner(a) || a.role === "admin" || (a.role === "chief" && isUnderChief(a, r)),
  // 本人は先に外す（管理者が自分のページを見ても自分についてのメモは出さない）
  "talent.viewLeadNotes": (a, r) => a.id !== r.memberId && (isOwner(a) || talentLineCovers(a, r)),
  "talent.writeLeadNote": (a, r) => a.id !== r.memberId && talentLineCovers(a, r),
  "talent.editLeadNote": (a, r) =>
    a.id !== r.about.memberId && talentLineCovers(a, r.about) && (r.authorId === a.id || a.role === "admin"),
  "talent.edit": (a) => a.role === "admin",
  "talent.editInfra": (a, r) => a.id === r.memberId || a.role === "admin",

  // 360度評価。AUTH_MODE=open では 3 つとも閉じる（lib/talent/access-rules.ts の computeR360* が重ねる）
  "r360.answer": (a, r) => a.id === r.raterId,
  // 結果は人の数値なので、タレントの詳細と同じ線（職制長は部下だけ・上長は直属だけ・同じ組の相手は見ない）
  "r360.viewResult": (a, r) => a.id === r.memberId || isOwner(a) || talentNumbersCover(a, r),
  "r360.admin": (a) => a.role === "admin",

  // 目標シート。AUTH_MODE=open と GOAL_AUDIENCE は lib/goals/access-rules.ts が重ねる。代表は見るだけ（どの項目も書かない）
  "goal.view": (a, r) => a.id === r.memberId || isOwner(a) || talentNumbersCover(a, r),
  "goal.editSelf": (a, r) => a.id === r.memberId && !isOwner(a),
  // 上長の欄は上長ライン（talentLineCovers）のうち、シートを見られる相手（talentNumbersCover）だけ。職制長は部下だけになる
  "goal.editLead": (a, r) =>
    !isOwner(a) && (a.role === "admin" || (a.id !== r.memberId && talentLineCovers(a, r) && talentNumbersCover(a, r))),
  "goal.editMgmt": (a) => a.role === "admin" && !isOwner(a),
  "goal.closePeriod": (a) => a.role === "admin" && !isOwner(a),
  "goal.exportCsv": (a) => a.role === "admin" || isOwner(a),

  // 会社DB は会社で共有しているスプレッドシートの写しなので、見られる職制を決めていなければ、ログインしている社員は全員見られる
  // （未ログインは can が先に拒否）。決めていれば、自職制がそのどれかに入っている人と、管理者として見ている管理者だけ。
  // 代表（評価面談で人を見る人）には出さない（代表の見え方は管理者でも外す）。
  // null（会社DB という機能）は社員なら通す。会社ごとの判定は会社を渡したときにする。
  // 外部の人は EXTERNAL_RULES が判定する（ここには来ない。来ても通さない）
  "company.view": (a, r) =>
    !isExternalActor(a) &&
    !isOwner(a) &&
    (r === null || r.viewerShokuseiIds.length === 0 || a.role === "admin" || r.viewerShokuseiIds.some((id) => a.shokuseiIds.has(id))),
  // 受けるのは、会社DB のそのプロジェクトの職制の職制長と管理者だけ（代表は見るだけ。外部の人は EXTERNAL_RULES に無いので拒否）
  "company.linkProject": (a, r) => !isOwner(a) && (a.role === "admin" || (a.role === "chief" && inOwnShokusei(a, r.shokuseiId))),
  // 組織図は社内の全員に共有している表の写しなので、ログインしている社員は全員見られる。外部の人には出さない
  "org.view": (a) => !isExternalActor(a),

  // 入退社（docs/onoff.md）。代表の見え方（isOwner）は管理者でも外す
  "onoff.use": (a) => !isOwner(a) && (a.role === "admin" || a.isBackoffice === true),
  "onoff.admin": (a) => !isOwner(a) && a.role === "admin",
  "onoff.registerMember": (a) => can(a, "onoff.use", null),
};

/**
 * 外部の人（Actor.isExternal）に許す操作の表。ここに無い操作はすべて拒否（fail-closed）。見るだけで、書く操作は 1 つも置かない。
 * - 職制DB のプロジェクト：external_access で指定した職制の、非公開でないプロジェクトのうち、本人がメンバー（主を含む）かタスクの担当のもの
 *   （非公開は本人がメンバーでも出さない）。タスクの出し方は lib/external.ts の externalVisibleTasks
 * - 会社DB：external_access で指定した会社だけ（行の出し方は lib/external.ts の externalCompanyRows）
 * お金・PL・台帳・360・目標・入退社・組織図・メンバー一覧・管理・ログ・提案はここに無いので、can が false を返す。
 */
export const EXTERNAL_RULES: { readonly [A in Action]?: Rule<A> } = {
  "project.view": (a, r) =>
    (a.externalShokuseiIds?.has(r.shokuseiId) ?? false) && !r.isPrivate && (isParticipant(a, r) || isTaskAssignee(a, r)),
  "company.view": (a, r) => r !== null && (a.externalCompanyIds?.has(r.companyId) ?? false),
};

/**
 * メンバーの雇用区分（社員・アルバイト・派遣・業務委託）を記録する・消す。管理者（master.edit）と、入退社で登録する人（onoff.registerMember）。
 * 労務が入社の流れで決め、管理者も直せる。新しい操作を足さず、2 つの判定の和にしている。
 */
export function canSetEmployment(actor: Actor | null): boolean {
  return can(actor, "master.edit", null) || can(actor, "onoff.registerMember", null);
}

/** 許可なら true。actor が null（未ログイン）なら常に false。 */
export function can<A extends Action>(actor: Actor | null, action: A, resource: Resources[A]): boolean {
  if (!actor) return false;
  if (!Object.hasOwn(RULES, action)) return false; // 未知の操作は拒否（fail-closed）
  if (isExternalActor(actor)) {
    // 外部の人は許可の表にある操作だけ（無ければ拒否）
    if (!Object.hasOwn(EXTERNAL_RULES, action)) return false;
    const external = EXTERNAL_RULES[action] as Rule<A>;
    return external(actor, resource) === true;
  }
  const rule = RULES[action] as Rule<A>;
  return rule(actor, resource) === true;
}

/**
 * 拒否なら 403 を投げる（Next.js の forbidden()。app/forbidden.tsx が表示される）。
 * Server Component / Server Action / Route Handler のどこからでも使える。
 */
export function assertCan<A extends Action>(
  actor: Actor | null,
  action: A,
  resource: Resources[A],
): asserts actor is Actor {
  if (!can(actor, action, resource)) forbidden();
}
