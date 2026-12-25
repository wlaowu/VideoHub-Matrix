SET LOCAL lock_timeout = '2s';
--> statement-breakpoint
ALTER TABLE "resource_library_channels" ADD COLUMN "rule_rescan_revision" bigint;--> statement-breakpoint
ALTER TABLE "resource_library_discoveries" ADD COLUMN "first_ingested_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "resource_library_discoveries" ADD COLUMN "review_summary" jsonb;--> statement-breakpoint
ALTER TABLE "resource_library_discoveries" ADD COLUMN "recheck_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "resource_library_cache_state" ADD COLUMN "review_cursor" uuid;--> statement-breakpoint
ALTER TABLE "resource_library_decisions" ADD COLUMN "decision_origin" text DEFAULT 'legacy_unknown' NOT NULL;--> statement-breakpoint
ALTER TABLE "resource_library_videos" ADD COLUMN "status_checked_at" timestamp(6) with time zone;--> statement-breakpoint
ALTER TABLE "resource_library_videos" ADD COLUMN "status_pending" jsonb;--> statement-breakpoint
-- Only replace exact shipped definitions. Never recreate removed rules, change
-- their order or enable an operator-disabled genre. Search terms match as a list.
WITH presets(theater, previous, replacement) AS (
 VALUES
  ('en'::resource_theater,
   '{"id":"en-ai-animation","name":"英文 AI 真人剧","genre":"ai_animation","enabled":false,"field":"title_description","include":[["ai live action drama"],["ai live action short drama"],["ai live action series"],["ai generated drama"],["ai generated short drama"],["ai generated vertical drama"],["ai short drama"]],"exclude":["trailer","reaction","teaser","recap"],"minDuration":null,"maxDuration":null,"minViews":null}'::jsonb,
   '{"id":"en-ai-animation","name":"英文 AI 真人剧","genre":"ai_animation","enabled":false,"field":"title_description","include":[["ai live action drama"],["ai live action short drama"],["ai live action series"],["ai generated drama"],["ai generated short drama"],["ai generated vertical drama"],["ai short drama"],["ai generated live action"],["ai live action movie"],["ai generated romance drama"]],"exclude":["trailer","reaction","teaser","recap"],"minDuration":null,"maxDuration":null,"minViews":null}'::jsonb),
  ('en'::resource_theater,
   '{"id":"en-animation","name":"英文动漫","genre":"animation","enabled":false,"field":"title_description","include":[["motion comic"],["motion comics"],["animated drama"],["animated short drama"],["ai animated drama"],["ai animation drama"],["donghua"],["anime series"],["animated series"]],"exclude":["trailer","reaction","teaser","recap"],"minDuration":null,"maxDuration":null,"minViews":null}'::jsonb,
   '{"id":"en-animation","name":"英文动漫","genre":"animation","enabled":false,"field":"title_description","include":[["motion comic"],["motion comics"],["animated drama"],["animated short drama"],["ai animated drama"],["ai animation drama"],["donghua"],["anime series"],["animated series"],["ai generated animation"],["ai generated animated drama"],["animated ai drama"],["ai animated series"],["3d animated drama"]],"exclude":["trailer","reaction","teaser","recap"],"minDuration":null,"maxDuration":null,"minViews":null}'::jsonb),
  ('en'::resource_theater,
   '{"id":"en-short-drama","name":"欧美真人短剧","genre":"live_action","enabled":true,"field":"title_description","include":[["short drama"],["vertical drama"],["mini drama"],["reelshort"],["dramabox"],["shortmax"],["full movie","billionaire"],["full movie","heiress"],["full movie","werewolf"],["full episodes","billionaire"],["full episodes","heiress"],["full episodes","werewolf"],["goodshort"],["vertical romance drama"]],"exclude":["trailer","teaser","reaction","recap"],"minDuration":300,"maxDuration":null,"minViews":null}'::jsonb,
   '{"id":"en-short-drama","name":"欧美真人短剧","genre":"live_action","enabled":true,"field":"title_description","include":[["short drama"],["vertical drama"],["mini drama"],["reelshort"],["dramabox"],["shortmax"],["full movie","billionaire"],["full movie","heiress"],["full movie","werewolf"],["full episodes","billionaire"],["full episodes","heiress"],["full episodes","werewolf"],["goodshort"],["vertical romance drama"],["kalostv"],["flextv"],["moboreels"],["stardusttv"],["kalos tv"],["flex tv"],["mobo reels"],["stardust tv"]],"exclude":["trailer","teaser","reaction","recap"],"minDuration":300,"maxDuration":null,"minViews":null}'::jsonb),
  ('zh'::resource_theater,
   '{"id":"ai-animation","name":"AI漫剧","genre":"ai_animation","enabled":true,"field":"title_description","include":[["AI漫剧"],["AI漫劇"],["AI动画"],["AI動畫"],["AI动漫"],["AI動漫"],["AI短剧","漫"]],"exclude":[],"minDuration":null,"maxDuration":null,"minViews":null}'::jsonb,
   '{"id":"ai-animation","name":"AI 真人剧","genre":"ai_animation","enabled":true,"field":"title_description","include":[["AI真人剧"],["AI真人劇"],["AI真人短剧"],["AI真人短劇"],["AI 真人剧"],["AI 真人劇"],["AI 真人短剧"],["AI 真人短劇"],["AI拟真人"],["AI擬真人"],["AI仿真人"],["AI生成真人"],["AI写实短剧"],["AI寫實短劇"]],"exclude":[],"minDuration":null,"maxDuration":null,"minViews":null}'::jsonb),
  ('zh'::resource_theater,
   '{"id":"animation","name":"漫剧与动画","genre":"animation","enabled":true,"field":"title_description","include":[["漫剧"],["漫劇"],["动态漫"],["動態漫"],["有声漫画"],["有聲漫畫"],["动画","全集"],["動畫","全集"]],"exclude":["预告片","預告片","花絮","采访","採訪","trailer"],"minDuration":null,"maxDuration":null,"minViews":null}'::jsonb,
   '{"id":"animation","name":"漫剧与动画","genre":"animation","enabled":true,"field":"title_description","include":[["漫剧"],["漫劇"],["动态漫"],["動態漫"],["有声漫画"],["有聲漫畫"],["动画","全集"],["動畫","全集"],["AI动画"],["AI動畫"],["AI动漫"],["AI動漫"],["AI 动画"],["AI 動畫"],["AI 动漫"],["AI 動漫"],["3D动画"],["3D動畫"]],"exclude":["预告片","預告片","花絮","采访","採訪","trailer"],"minDuration":null,"maxDuration":null,"minViews":null}'::jsonb)
), desired AS (
 SELECT s.theater,
   CASE WHEN s.theater='en' AND s.config->'queries'='["vertical drama full movie","short drama full episodes","reelshort full movie","ai live action drama full movie english","donghua english dub full episodes","dramabox full episodes","shortmax full movie","ai generated short drama full movie","motion comic full episodes english","goodshort full movie","animated drama full episodes english","ai live action short drama english","vertical romance drama","billionaire romance full movie","english dubbed animated short drama","ai generated drama full episodes english","ceo revenge short drama full movie","werewolf romance full movie","english dubbed short drama full movie","ai short drama full movie english","anime series english dub full episodes","chinese short drama english dub full movie","korean short drama english dubbed full episodes","ai live action series english full episodes","animated series full episodes english dub","mini drama full episodes english","contract marriage short drama full movie","english dubbed ai generated vertical drama","second chance romance short drama full episodes","motion comics english dub full movie"]'::jsonb
     THEN jsonb_set(s.config,'{queries}','["vertical drama full movie","short drama full episodes","reelshort full movie","ai live action drama full movie english","donghua english dub full episodes","dramabox full episodes","shortmax full movie","ai generated short drama full movie","motion comic full episodes english","goodshort full movie","animated drama full episodes english","ai live action short drama english","vertical romance drama","billionaire romance full movie","english dubbed animated short drama","kalostv full movie english","ceo revenge short drama full movie","werewolf romance full movie","english dubbed short drama full movie","flextv full episodes english","anime series english dub full episodes","chinese short drama english dub full movie","korean short drama english dubbed full episodes","ai live action series english full episodes","animated series full episodes english dub","mini drama full episodes english","contract marriage short drama full movie","moboreels mafia romance full movie","second chance romance short drama full episodes","stardusttv secret baby full movie"]'::jsonb)
     ELSE s.config END AS config,
   coalesce((
     SELECT jsonb_agg(CASE WHEN p.replacement IS NULL THEN r.value
       ELSE jsonb_set(p.replacement,'{enabled}',r.value->'enabled') END ORDER BY r.pos)
     FROM jsonb_array_elements(s.rules) WITH ORDINALITY r(value,pos)
     LEFT JOIN presets p ON p.theater=s.theater AND r.value ? 'enabled'
       AND r.value-'enabled'=p.previous-'enabled'
   ),s.rules) AS rules
 FROM resource_library_settings s
), changed AS (
 UPDATE resource_library_settings s SET config=d.config,rules=d.rules,
   revision=s.revision+1,rules_revision=s.rules_revision+(s.rules<>d.rules)::int
 FROM desired d WHERE s.theater=d.theater AND (s.config<>d.config OR s.rules<>d.rules)
 RETURNING s.theater
)
UPDATE resource_library_cache_state c SET settings_version=settings_version+1,
 rules_version=rules_version+1,jobs_version=jobs_version+1
FROM changed WHERE c.theater=changed.theater;
--> statement-breakpoint
-- Enqueue progressively through the normal collector, never reset scan watermarks.
UPDATE resource_library_channels c SET rule_rescan_revision=s.rules_revision
FROM resource_library_settings s WHERE s.theater='en' AND c.theater=s.theater
 AND c.state='active' AND c.quiet_scans>=3 AND NOT c.backfill_pending;
