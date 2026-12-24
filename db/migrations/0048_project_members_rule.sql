-- プロジェクトのメンバー（project_members）を決まりの集合にそろえる（docs/spec.md §1「プロジェクト」・lib/projects/members.ts）。
-- 決まり：主 ＋ 自職制のタスク（受け手なし・再依頼でない・中止でない。完了も含む）の担当 ＋ 会社DB から受けた仮想プロジェクトでは
-- その PJ ID の会社DB のタスク（停止を除く）の担当・関わる人のうち主な職制が同じ社員。決まりに無い行を消し、足りない行を足す。何度流しても同じ結果。
delete from project_members pm
where not exists (
  select 1 from (
  select p.id as project_id, p.owner_member_id as member_id from projects p where p.owner_member_id is not null
  union
  select t.project_id, t.assignee_member_id from tasks t
   where t.assignee_member_id is not null and t.receiver_shokusei_id is null and t.parent_task_id is null and t.status <> 'canceled'
  union
  select p.id, x.member_id from projects p
   join sheet_tasks st on st.company_id = p.company_id and st.pj_id = p.sheet_pj_id
   cross join lateral unnest(array_prepend(st.assignee_member_id, st.collaborator_member_ids)) as x(member_id)
   join members m on m.id = x.member_id
   where p.sheet_pj_id is not null and p.sheet_unlinked_at is null and p.archived_at is null
     and st.status is distinct from '停止'
     and m.primary_shokusei_id = p.shokusei_id and m.is_external = false and m.archived_at is null
  ) r where r.project_id = pm.project_id and r.member_id = pm.member_id
);
--> statement-breakpoint
insert into project_members (project_id, member_id)
select distinct r.project_id, r.member_id from (
  select p.id as project_id, p.owner_member_id as member_id from projects p where p.owner_member_id is not null
  union
  select t.project_id, t.assignee_member_id from tasks t
   where t.assignee_member_id is not null and t.receiver_shokusei_id is null and t.parent_task_id is null and t.status <> 'canceled'
  union
  select p.id, x.member_id from projects p
   join sheet_tasks st on st.company_id = p.company_id and st.pj_id = p.sheet_pj_id
   cross join lateral unnest(array_prepend(st.assignee_member_id, st.collaborator_member_ids)) as x(member_id)
   join members m on m.id = x.member_id
   where p.sheet_pj_id is not null and p.sheet_unlinked_at is null and p.archived_at is null
     and st.status is distinct from '停止'
     and m.primary_shokusei_id = p.shokusei_id and m.is_external = false and m.archived_at is null
) r
on conflict do nothing;
