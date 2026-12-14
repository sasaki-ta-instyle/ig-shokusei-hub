-- タレント指標の並び順をそろえる。食事会の出席率はイベントの出席率に含めるのでアーカイブする（これまでの値は消さずに残す）。
-- お弁当の注文率は並びの指定に無いので、いちばん後ろに置く。
UPDATE "talent_metrics" SET "sort_order" = CASE "key"
  WHEN 'review_360' THEN 10
  WHEN 'overtime_hours' THEN 20
  WHEN 'late_count' THEN 30
  WHEN 'flex_ticket_count' THEN 40
  WHEN 'telework_ticket_count' THEN 50
  WHEN 'paid_leave_usage' THEN 60
  WHEN 'thanks_sent_count' THEN 70
  WHEN 'thanks_received_count' THEN 80
  WHEN 'event_attendance' THEN 90
  WHEN 'bento_order' THEN 100
  WHEN 'dinner_attendance' THEN 110
  ELSE "sort_order" END;
--> statement-breakpoint
UPDATE "talent_metrics" SET "archived_at" = now() WHERE "key" = 'dinner_attendance' AND "archived_at" IS NULL;
