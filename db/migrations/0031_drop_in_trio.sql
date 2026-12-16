-- 上長ラインの三人組（in_trio）をやめ、三人組 = 管理者が組む r360_groups にする。上長ライン（lead_member_id）はそのまま
ALTER TABLE "members" DROP COLUMN "in_trio";