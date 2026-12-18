-- 役割がメンバーでもプロジェクトを作れる印（管理者が付ける）。既定は付けない。
ALTER TABLE "members" ADD COLUMN "can_create_project" boolean DEFAULT false NOT NULL;
