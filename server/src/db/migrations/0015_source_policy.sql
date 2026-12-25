SET LOCAL lock_timeout = '2s';
--> statement-breakpoint
ALTER TABLE "resource_library_channels" ADD COLUMN "source_blocked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "resource_library_videos" ADD COLUMN "source_hold" text;--> statement-breakpoint
ALTER TABLE "resource_library_videos" ADD CONSTRAINT "resource_video_source_hold" CHECK ("resource_library_videos"."source_hold" in ('blocked','review'));
--> statement-breakpoint
-- Store policy separately from editorial decisions. No user text is evaluated as regex.
CREATE FUNCTION resource_brand_patterns(p jsonb) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT string_agg(
    CASE lower(name)
      WHEN 'goodshort' THEN 'good[-_.]?short'
      ELSE lower(regexp_replace(name,'([a-z0-9])([A-Z])','\1[-_. ]?\2','g'))
    END, '|' ORDER BY name)
  FROM jsonb_array_elements_text(p->'brands') AS b(name)
  WHERE name ~ '^[A-Za-z][A-Za-z0-9]{3,31}$'
$$;
--> statement-breakpoint
CREATE FUNCTION resource_channel_held(p jsonb, author text, title text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT p->'blockedChannels' ? author OR EXISTS (
    SELECT FROM jsonb_array_elements_text(p->'brands') b(name)
    WHERE lower(name) = regexp_replace(regexp_replace(lower(normalize(coalesce(title,''),NFKC)), '[ ._-]', '', 'g'), 'official$', '')
  )
$$;
--> statement-breakpoint
CREATE FUNCTION resource_video_hold(p jsonb, patterns text, author text, vid text, m jsonb)
RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  content text;
  term text;
BEGIN
  IF resource_channel_held(p,author,m->>'channelTitle') THEN RETURN 'blocked'; END IF;
  IF patterns IS NULL THEN RETURN NULL; END IF;
  content := lower(normalize(concat_ws(chr(10),m->>'channelTitle',m->>'title',m->>'description'),NFKC));
  term := '(?:' || patterns || ')(?:official|app)?(?![a-z0-9])';
  IF content !~ ('(?<![a-z0-9])' || term) THEN RETURN NULL; END IF;
  IF content ~ ('(?:©|\mcopyright\M|\m(?:produced|distributed|licensed) by\M|出品方?|版權|版权)[ :：©0-9.-]*' || term)
    OR content ~ ('(?<![a-z0-9])' || term || '(?:\.(?:com|tv|app|net)\M|[ ]+(?:originals?|presents)\M|出品)')
  THEN RETURN 'blocked'; END IF;
  IF p->'reviewedVideos' ? vid THEN RETURN NULL; END IF;
  RETURN 'review';
END $$;
--> statement-breakpoint
-- Recalculate only for changes to the original source, not for view count refreshes.
CREATE FUNCTION resource_video_policy_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p jsonb;
BEGIN
  IF TG_OP='UPDATE' AND OLD.channel_id=NEW.channel_id AND
     OLD.metadata->'title' IS NOT DISTINCT FROM NEW.metadata->'title' AND
     OLD.metadata->'channelTitle' IS NOT DISTINCT FROM NEW.metadata->'channelTitle' AND
     OLD.metadata->'description' IS NOT DISTINCT FROM NEW.metadata->'description'
  THEN RETURN NEW; END IF;
  IF NEW.theater IS NULL THEN RETURN NEW; END IF;
  SELECT config->'sourcePolicy' INTO STRICT p FROM resource_library_settings WHERE theater=NEW.theater;
  NEW.source_hold := resource_video_hold(p,resource_brand_patterns(p),NEW.channel_id,NEW.id,NEW.metadata);
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER resource_video_policy BEFORE INSERT OR UPDATE OF metadata,channel_id
ON resource_library_videos FOR EACH ROW EXECUTE FUNCTION resource_video_policy_write();
--> statement-breakpoint
CREATE FUNCTION resource_channel_policy_write() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p jsonb;
BEGIN
  IF NEW.theater IS NULL THEN RETURN NEW; END IF;
  SELECT config->'sourcePolicy' INTO STRICT p FROM resource_library_settings WHERE theater=NEW.theater;
  NEW.source_blocked := resource_channel_held(p,NEW.id,NEW.metadata->>'title');
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER resource_channel_policy BEFORE INSERT OR UPDATE OF metadata
ON resource_library_channels FOR EACH ROW EXECUTE FUNCTION resource_channel_policy_write();
--> statement-breakpoint
CREATE FUNCTION resource_source_policy_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE p jsonb := NEW.config->'sourcePolicy';
  prior jsonb := OLD.config->'sourcePolicy';
  patterns text := resource_brand_patterns(p);
  brands_changed boolean := prior->'brands' IS DISTINCT FROM p->'brands';
BEGIN
  IF p IS NULL THEN RAISE EXCEPTION 'Missing source policy'; END IF;
  UPDATE resource_library_channels c SET source_blocked=resource_channel_held(p,c.id,c.metadata->>'title'),
    revision=c.revision+1
    WHERE c.theater=NEW.theater
      AND (brands_changed OR (prior->'blockedChannels' ? c.id) IS DISTINCT FROM (p->'blockedChannels' ? c.id))
      AND c.source_blocked IS DISTINCT FROM resource_channel_held(p,c.id,c.metadata->>'title');
  WITH decisions AS MATERIALIZED (
    SELECT v.id, CASE WHEN c.source_blocked THEN 'blocked' ELSE
      resource_video_hold(p,patterns,v.channel_id,v.id,v.metadata) END AS hold
    FROM resource_library_videos v
    JOIN resource_library_channels c ON v.theater=c.theater AND v.channel_id=c.id
    WHERE v.theater=NEW.theater
      AND (brands_changed OR
        (prior->'blockedChannels' ? v.channel_id) IS DISTINCT FROM (p->'blockedChannels' ? v.channel_id) OR
        (prior->'reviewedVideos' ? v.id) IS DISTINCT FROM (p->'reviewedVideos' ? v.id))
  )
  UPDATE resource_library_videos v SET source_hold=d.hold,revision=v.revision+1
    FROM decisions d WHERE v.theater=NEW.theater AND v.id=d.id AND v.source_hold IS DISTINCT FROM d.hold;
  UPDATE resource_library_cache_state SET catalog_version=catalog_version+1
    WHERE theater=NEW.theater AND EXISTS(SELECT FROM resource_library_videos WHERE theater=NEW.theater);
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER resource_source_policy AFTER UPDATE OF config ON resource_library_settings
FOR EACH ROW WHEN (OLD.config->'sourcePolicy' IS DISTINCT FROM NEW.config->'sourcePolicy')
EXECUTE FUNCTION resource_source_policy_change();
--> statement-breakpoint
-- Replace individual factory searches. Preserve operator terms and rule order.
WITH replacements(old, fresh) AS (VALUES
  ('reelshort full movie','family reunion short drama full episodes'),
  ('dramabox full episodes','mistaken identity mini drama full movie'),
  ('shortmax full movie','hidden heir vertical drama full movie'),
  ('goodshort full movie','rebirth revenge short drama english dub'),
  ('kalostv full movie english','historical romance mini drama english sub'),
  ('flextv full episodes english','fantasy romance short drama full episodes'),
  ('moboreels mafia romance full movie','time travel short drama english dub full movie'),
  ('stardusttv secret baby full movie','independent vertical drama original series full episodes')
), desired AS (
  SELECT s.theater, CASE WHEN s.theater='en' THEN jsonb_set(s.config,'{queries}',coalesce((
    SELECT jsonb_agg(term ORDER BY pos) FROM (
      SELECT coalesce(r.fresh,t.q) term,min(t.n) pos
      FROM jsonb_array_elements_text(s.config->'queries') WITH ORDINALITY t(q,n)
      LEFT JOIN replacements r ON r.old=lower(trim(t.q))
      GROUP BY coalesce(r.fresh,t.q)
    ) q
  ),'[]')) ELSE s.config END AS config,
  CASE WHEN s.theater='en' THEN coalesce((
    SELECT jsonb_agg(CASE WHEN rule->>'id'='en-short-drama' AND kept.terms IS NOT NULL
      THEN jsonb_set(rule,'{include}',kept.terms) ELSE rule END ORDER BY n)
    FROM jsonb_array_elements(s.rules) WITH ORDINALITY AS r(rule,n)
    CROSS JOIN LATERAL (
      SELECT jsonb_agg(g ORDER BY k) AS terms FROM jsonb_array_elements(rule->'include') WITH ORDINALITY AS x(g,k)
      WHERE jsonb_array_length(g)<>1 OR lower(replace(g->>0,' ','')) NOT IN
        ('dramabox','reelshort','shortmax','goodshort','kalostv','flextv','moboreels','stardusttv')
    ) kept
  ),'[]') ELSE s.rules END AS rules FROM resource_library_settings s
)
UPDATE resource_library_settings s SET config=d.config || '{"sourcePolicy":{"brands":["DramaBox","ReelShort","ShortMax","GoodShort","KalosTV","FlexTV","MoboReels","StardustTV"],"blockedChannels":[],"reviewedVideos":[]}}'::jsonb,
  rules=d.rules,revision=s.revision+1,rules_revision=s.rules_revision+1
  FROM desired d WHERE s.theater=d.theater;
--> statement-breakpoint
UPDATE resource_library_cache_state SET settings_version=settings_version+1, rules_version=rules_version+1;
