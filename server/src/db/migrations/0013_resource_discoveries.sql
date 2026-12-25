CREATE TABLE "resource_library_discoveries" (
	"theater" "resource_theater" NOT NULL,
	"video_id" text NOT NULL,
	"first_seen_at" timestamp(6) with time zone NOT NULL,
	"excluded_revision" bigint,
	CONSTRAINT "resource_library_discoveries_theater_video_id_pk" PRIMARY KEY("theater","video_id")
);
--> statement-breakpoint
-- Old jobs retain their immutable evidence. Only stable, non-stored automatic negatives
-- use the revision cache. A moderator's decision is always authoritative.
-- Expand each cursor map once. Per-video lookups would decompress the entire job
-- repeatedly on large historical batches. The earliest timestamp wins across maps.
WITH evidence AS (
 SELECT j.theater::text::resource_theater theater,e.key AS id,
   to_timestamp(e.value::double precision/1000) AS seen,
   null::jsonb decision
 FROM resource_library_jobs j CROSS JOIN LATERAL jsonb_each_text(j.cursor->'discoveryEvents') e
 WHERE j.theater IN ('zh','en') AND e.value ~ '^[0-9]{1,15}$'
 UNION ALL
 SELECT j.theater::text::resource_theater,d.key,
   (d.value->>'checkedAt')::timestamptz,d.value
 FROM resource_library_jobs j CROSS JOIN LATERAL jsonb_each(j.cursor->'publicationDecisions') d
 WHERE j.theater IN ('zh','en')
 UNION ALL
 SELECT j.theater::text::resource_theater,r.key,
   to_timestamp((r.value->>'firstSeenAt')::double precision/1000),NULL::jsonb
 FROM resource_library_jobs j CROSS JOIN LATERAL jsonb_each(j.cursor->'reviewOutcomes') r
 WHERE j.theater IN ('zh','en') AND r.value->>'firstSeenAt' ~ '^[0-9]{1,15}$'
 UNION ALL
 SELECT theater,id,created_at,NULL::jsonb FROM resource_library_videos
)
INSERT INTO resource_library_discoveries(theater,video_id,first_seen_at,excluded_revision)
SELECT theater,id,min(seen),max((decision->>'rulesRevision')::bigint)
 FILTER(WHERE theater='en' AND decision->>'state'='rejected' AND decision->>'source'='latest'
 AND decision->'reasons' ? 'rules_not_matched')
FROM evidence WHERE seen IS NOT NULL GROUP BY theater,id;
--> statement-breakpoint
-- Upgrade only known presets. Custom searches and edited rule groups take precedence.
WITH preset AS (
 SELECT s.theater,
 CASE WHEN config->'queries' IN ('["vertical drama full movie", "short drama full episodes", "reelshort full movie", "dramabox full episodes", "vertical romance drama", "shortmax full movie"]'::jsonb,
'["vertical drama full movie", "short drama full episodes", "reelshort full movie", "dramabox full episodes", "shortmax full movie", "goodshort full movie", "vertical romance drama", "billionaire romance full movie", "ceo revenge drama full movie", "werewolf romance full movie"]'::jsonb,
'["vertical drama full movie", "short drama full episodes", "reelshort full movie", "dramabox full episodes", "shortmax full movie", "goodshort full movie", "vertical romance drama", "billionaire romance full movie", "ceo revenge drama full movie", "werewolf romance full movie", "english dubbed short drama full movie", "english sub vertical drama full episodes", "chinese short drama english dub full movie", "korean short drama english sub full episodes", "micro drama full movie english", "mini drama full episodes english", "contract marriage short drama full movie", "hidden identity vertical drama full movie", "second chance romance short drama full episodes", "reborn revenge short drama full movie", "secret heiress short drama full movie", "single mom billionaire drama full episodes", "mafia romance vertical drama full movie", "alpha werewolf short drama full episodes", "historical romance short drama full movie", "fantasy short drama english dub full movie", "ai short drama full movie english", "animated short drama full episodes english", "donghua english dub full episodes", "motion comic full episodes english"]'::jsonb) THEN jsonb_set(config,'{queries}','["vertical drama full movie", "short drama full episodes", "reelshort full movie", "ai live action drama full movie english", "donghua english dub full episodes", "dramabox full episodes", "shortmax full movie", "ai generated short drama full movie", "motion comic full episodes english", "goodshort full movie", "animated drama full episodes english", "ai live action short drama english", "vertical romance drama", "billionaire romance full movie", "english dubbed animated short drama", "ai generated drama full episodes english", "ceo revenge short drama full movie", "werewolf romance full movie", "english dubbed short drama full movie", "ai short drama full movie english", "anime series english dub full episodes", "chinese short drama english dub full movie", "korean short drama english dubbed full episodes", "ai live action series english full episodes", "animated series full episodes english dub", "mini drama full episodes english", "contract marriage short drama full movie", "english dubbed ai generated vertical drama", "second chance romance short drama full episodes", "motion comics english dub full movie"]'::jsonb) ELSE config END config,
 (SELECT jsonb_agg(CASE WHEN r.value-'enabled'=o.value-'enabled'
 THEN jsonb_set(n.value,'{enabled}',CASE WHEN s.revision=0 AND s.rules_revision=1 THEN 'true'::jsonb ELSE r.value->'enabled' END)
 ELSE r.value END ORDER BY r.ord)
 FROM jsonb_array_elements(s.rules) WITH ORDINALITY r(value,ord)
 LEFT JOIN jsonb_array_elements('[{"id": "en-ai-animation", "name": "英文AI漫剧", "genre": "ai_animation", "enabled": false, "field": "title_description", "include": [["ai animated drama"], ["ai animation", "drama"]], "exclude": [], "minDuration": null, "maxDuration": null, "minViews": null}, {"id": "en-animation", "name": "英文漫剧动画", "genre": "animation", "enabled": false, "field": "title_description", "include": [["motion comic"], ["animated drama"]], "exclude": [], "minDuration": null, "maxDuration": null, "minViews": null}, {"id": "en-short-drama", "name": "欧美真人短剧", "genre": "live_action", "enabled": true, "field": "title_description", "include": [["short drama"], ["vertical drama"], ["mini drama"], ["reelshort"], ["dramabox"], ["shortmax"], ["full movie", "billionaire"], ["full movie", "heiress"], ["full movie", "werewolf"], ["full episodes", "billionaire"], ["full episodes", "heiress"], ["full episodes", "werewolf"]], "exclude": ["trailer", "teaser", "reaction", "recap"], "minDuration": 300, "maxDuration": null, "minViews": null}]'::jsonb) o ON o.value->>'id'=r.value->>'id'
 LEFT JOIN jsonb_array_elements('[{"id": "en-ai-animation", "name": "英文 AI 真人剧", "genre": "ai_animation", "enabled": false, "field": "title_description", "include": [["ai live action drama"], ["ai live action short drama"], ["ai live action series"], ["ai generated drama"], ["ai generated short drama"], ["ai generated vertical drama"], ["ai short drama"]], "exclude": ["trailer", "reaction", "teaser", "recap"], "minDuration": null, "maxDuration": null, "minViews": null}, {"id": "en-animation", "name": "英文动漫", "genre": "animation", "enabled": false, "field": "title_description", "include": [["motion comic"], ["motion comics"], ["animated drama"], ["animated short drama"], ["ai animated drama"], ["ai animation drama"], ["donghua"], ["anime series"], ["animated series"]], "exclude": ["trailer", "reaction", "teaser", "recap"], "minDuration": null, "maxDuration": null, "minViews": null}, {"id": "en-short-drama", "name": "欧美真人短剧", "genre": "live_action", "enabled": true, "field": "title_description", "include": [["short drama"], ["vertical drama"], ["mini drama"], ["reelshort"], ["dramabox"], ["shortmax"], ["full movie", "billionaire"], ["full movie", "heiress"], ["full movie", "werewolf"], ["full episodes", "billionaire"], ["full episodes", "heiress"], ["full episodes", "werewolf"], ["goodshort"], ["vertical romance drama"]], "exclude": ["trailer", "teaser", "reaction", "recap"], "minDuration": 300, "maxDuration": null, "minViews": null}]'::jsonb) n ON n.value->>'id'=r.value->>'id') rules
 FROM resource_library_settings s WHERE s.theater='en'
)
UPDATE resource_library_settings s SET config=p.config,rules=coalesce(p.rules,s.rules),
 revision=s.revision+1,rules_revision=s.rules_revision+(s.rules IS DISTINCT FROM coalesce(p.rules,s.rules))::int
FROM preset p WHERE s.theater=p.theater AND (s.config<>p.config OR s.rules<>p.rules);
--> statement-breakpoint
UPDATE resource_library_cache_state SET settings_version=settings_version+1,
 rules_version=rules_version+1,jobs_version=jobs_version+1 WHERE theater='en';
--> statement-breakpoint
-- Apply the first low-yield interval only to channels with three complete quiet scans.
UPDATE resource_library_channels c SET next_scan_at=greatest(c.next_scan_at,
 c.last_scan_at+make_interval(hours=>greatest((s.config->>'syncHours')::int,
 CASE WHEN coalesce(c.last_qualified_at,c.created_at)<=now()-interval '14 days' THEN 72 ELSE 48 END)))
FROM resource_library_settings s WHERE s.theater=c.theater AND c.theater='en'
 AND c.state='active' AND NOT c.backfill_pending AND c.last_scan_at IS NOT NULL
 AND c.quiet_scans>=3 AND c.created_at<=now()-interval '3 days'
 AND coalesce(c.last_qualified_at,'-infinity')<now()-interval '7 days';
