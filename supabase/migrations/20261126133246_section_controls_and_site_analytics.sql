CREATE TABLE private.site_sections (
    key text PRIMARY KEY,
    label text NOT NULL,
    path text NOT NULL DEFAULT '',
    parent_key text REFERENCES private.site_sections(key),
    selector text,
    page_key text,
    enabled boolean NOT NULL DEFAULT true,
    maintenance_message text NOT NULL DEFAULT 'This section is being updated. Please check back shortly.',
    revision bigint NOT NULL DEFAULT 1,
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
ALTER TABLE private.site_sections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.site_sections FROM PUBLIC,anon,authenticated;


INSERT INTO private.site_sections(key,label,path,parent_key,selector,page_key) SELECT value->>'key',value->>'label',coalesce(value->>'path',''),value->>'parent',value->>'selector',value->>'on' FROM jsonb_array_elements('[{"key":"home","label":"USSE Home","path":"/"},{"key":"agency","label":"AJM Agency","path":"/ajm-aloe-jamaica"},{"key":"directory","label":"AJM Directory","path":"/ajm-advertising-hub"},{"key":"webpages","label":"Business webpages","path":"/ajm-business-page"},{"key":"marketplace","label":"Marketplace","path":"/marketplace"},{"key":"jobs","label":"JobZone","path":"/jobs"},{"key":"consultancy","label":"USSE Consultancy","path":"/usse-consultancy"},{"key":"logistics","label":"PISTOL","path":"/pistol-operations-logistics"},{"key":"home-branches","label":"Enterprise branches","parent":"home","selector":"#branches"},{"key":"home-about","label":"About USSE","parent":"home","selector":"#about"},{"key":"home-services","label":"USSE services","parent":"home","selector":"#services"},{"key":"home-gallery","label":"USSE gallery","parent":"home","selector":"#gallery"},{"key":"home-contact","label":"USSE contact","parent":"home","selector":"#booking"},{"key":"agency-overview","label":"Agency overview","parent":"agency","selector":"#overview"},{"key":"agency-services","label":"Agency services","parent":"agency","selector":"#services"},{"key":"agency-pricing","label":"Agency pricing","parent":"agency","selector":"#pricing"},{"key":"agency-assets","label":"Agency assets","parent":"agency","selector":"#assets"},{"key":"agency-contact","label":"Agency contact","parent":"agency","selector":"#contact"},{"key":"directory-browse","label":"Directory listings","parent":"directory","selector":"#featured-listings-container,#classifieds-wrapper,#classifieds-section"},{"key":"directory-promotions","label":"Directory advertising","parent":"directory","selector":"#directory-featured-ads"},{"key":"webpage-packages","label":"Webpage packages","parent":"webpages","selector":"#webpage-packages-modal","on":"directory"},{"key":"marketplace-browse","label":"Marketplace posts","parent":"marketplace","selector":"#marketplace-results"},{"key":"marketplace-promotions","label":"Marketplace advertising","parent":"marketplace","selector":"#marketplace-sponsored"},{"key":"jobs-browse","label":"Vacancies and vacancy flyers","parent":"jobs","selector":"#job-list"},{"key":"jobs-apply","label":"How to apply","parent":"jobs","selector":"#apply"}]'::jsonb);

CREATE TABLE private.site_analytics_settings (
    singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
    tracking_since timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.site_analytics_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.site_analytics_settings FROM PUBLIC,anon,authenticated;
INSERT INTO private.site_analytics_settings DEFAULT VALUES;

CREATE TABLE private.site_traffic_events (
    id uuid PRIMARY KEY,
    page_view_id uuid NOT NULL,
    visitor_id uuid,
    session_id uuid,
    section_key text NOT NULL REFERENCES private.site_sections(key),
    page_path text NOT NULL CHECK(length(page_path) BETWEEN 1 AND 300),
    event_type text NOT NULL CHECK(event_type IN ('page_view','section_view','contact','share','search','apply','outbound')),
    referrer_host text NOT NULL DEFAULT '' CHECK(length(referrer_host)<=253),
    campaign_source text NOT NULL DEFAULT '' CHECK(length(campaign_source)<=80),
    campaign_medium text NOT NULL DEFAULT '' CHECK(length(campaign_medium)<=80),
    campaign_name text NOT NULL DEFAULT '' CHECK(length(campaign_name)<=100),
    device text NOT NULL CHECK(device IN ('mobile','tablet','desktop','other')),
    maintenance boolean NOT NULL DEFAULT false,
    occurred_at timestamptz NOT NULL DEFAULT now(),
    CHECK((visitor_id IS NULL)=(session_id IS NULL))
);
ALTER TABLE private.site_traffic_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.site_traffic_events FROM PUBLIC,anon,authenticated;
CREATE INDEX site_traffic_time_section_idx ON private.site_traffic_events(occurred_at,section_key);
CREATE INDEX site_traffic_visitor_time_idx ON private.site_traffic_events(visitor_id,occurred_at);
CREATE UNIQUE INDEX site_traffic_view_once_idx ON private.site_traffic_events(page_view_id,section_key,event_type) WHERE event_type IN ('page_view','section_view');

CREATE FUNCTION private.site_section_enabled(p_key text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $function$
DECLARE current_key text:=p_key; parent text; active boolean; seen text[]:='{}';
BEGIN
    WHILE current_key IS NOT NULL LOOP
        IF current_key=ANY(seen) THEN RETURN false; END IF;
        seen:=seen||current_key;
        SELECT parent_key,enabled INTO parent,active FROM private.site_sections WHERE key=current_key;
        IF NOT FOUND OR NOT active THEN RETURN false; END IF;
        current_key:=parent;
    END LOOP;
    RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION private.site_section_enabled(text) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.site_sections() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
    SELECT jsonb_build_object('sections',coalesce(jsonb_agg(jsonb_build_object(
        'key',key,'label',label,'path',path,'parent',parent_key,'selector',selector,'on',page_key,
        'enabled',enabled,'message',maintenance_message,'revision',revision) ORDER BY parent_key NULLS FIRST,key),'[]'))
    FROM private.site_sections;
$function$;
CREATE FUNCTION public.site_sections() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$ SELECT private.site_sections(); $function$;
REVOKE ALL ON FUNCTION private.site_sections(),public.site_sections() FROM PUBLIC,anon,authenticated;
GRANT USAGE ON SCHEMA private TO anon,authenticated;
GRANT EXECUTE ON FUNCTION private.site_sections(),public.site_sections() TO anon,authenticated;

CREATE FUNCTION private.manage_site_sections(p_action text,p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $function$
DECLARE uid uuid:=auth.uid(); current private.site_sections; message text;
BEGIN
    IF uid IS NULL OR NOT private.app_is_admin(uid) OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=uid AND email_confirmed_at IS NOT NULL) THEN
        RAISE EXCEPTION 'An active, verified administrator account is required.' USING ERRCODE='42501';
    END IF;
    IF p_action='update' THEN
        SELECT * INTO current FROM private.site_sections WHERE key=p_payload->>'key' FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Choose an existing section.'; END IF;
        IF jsonb_typeof(p_payload->'enabled') IS DISTINCT FROM 'boolean' THEN RAISE EXCEPTION 'Choose on or off.'; END IF;
        message:=trim(coalesce(p_payload->>'message',current.maintenance_message));
        IF length(message) NOT BETWEEN 5 AND 240 THEN RAISE EXCEPTION 'Use an update message between 5 and 240 characters.'; END IF;
        IF current.enabled IS DISTINCT FROM (p_payload->>'enabled')::boolean OR current.maintenance_message<>message THEN
            IF current.revision IS DISTINCT FROM (p_payload->>'revision')::bigint THEN
                RAISE EXCEPTION 'This section changed. Refresh the settings and try again.' USING ERRCODE='40001';
            END IF;
            UPDATE private.site_sections SET enabled=(p_payload->>'enabled')::boolean,maintenance_message=message,
                revision=revision+1,updated_at=clock_timestamp(),updated_by=uid WHERE key=current.key;
        END IF;
    ELSIF p_action IS DISTINCT FROM 'list' THEN RAISE EXCEPTION 'Choose list or update.';
    END IF;
    RETURN private.site_sections();
END;
$function$;
CREATE FUNCTION public.manage_site_sections(p_action text,p_payload jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $function$ SELECT private.manage_site_sections(p_action,p_payload); $function$;
REVOKE ALL ON FUNCTION private.manage_site_sections(text,jsonb),public.manage_site_sections(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.manage_site_sections(text,jsonb),public.manage_site_sections(text,jsonb) TO authenticated;

CREATE FUNCTION private.record_site_traffic(p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $function$
DECLARE event_id uuid:=(p_payload->>'id')::uuid; view_id uuid:=(p_payload->>'page_view_id')::uuid;
    visitor uuid:=nullif(p_payload->>'visitor_id','')::uuid; session uuid:=nullif(p_payload->>'session_id','')::uuid;
    section text:=p_payload->>'section'; kind text:=p_payload->>'event'; page text:=p_payload->>'path'; root_key text; inserted integer;
BEGIN
    root_key:=CASE
        WHEN page='/' THEN 'home'
        WHEN page='/ajm-aloe-jamaica' THEN 'agency'
        WHEN page='/ajm-advertising-hub' THEN 'directory'
        WHEN page='/usse-consultancy' THEN 'consultancy'
        WHEN page='/pistol-operations-logistics' THEN 'logistics'
        WHEN page ~ '^/ajm-business-page\?listing=[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$' THEN 'webpages'
        WHEN page='/marketplace' OR page ~ '^/marketplace\?id=[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$' THEN 'marketplace'
        WHEN page IN('/jobs','/post-a-job') OR page ~ '^/jobs/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$' THEN 'jobs'
        ELSE NULL END;
    IF event_id IS NULL OR view_id IS NULL OR (visitor IS NULL)<>(session IS NULL)
        OR kind IS NULL OR kind NOT IN ('page_view','section_view','contact','share','search','apply','outbound')
        OR root_key IS NULL OR NOT EXISTS(SELECT 1 FROM private.site_sections WHERE key=section AND
            ((kind<>'section_view' AND key=root_key) OR (kind='section_view' AND coalesce(page_key,parent_key)=root_key)))
        THEN RAISE EXCEPTION 'Invalid traffic event.'; END IF;
    IF EXISTS(SELECT 1 FROM private.site_traffic_events WHERE id=event_id) THEN RETURN jsonb_build_object('accepted',true,'duplicate',true); END IF;
    IF visitor IS NOT NULL AND (SELECT count(*) FROM private.site_traffic_events WHERE visitor_id=visitor AND occurred_at>now()-interval '1 minute')>=120 THEN
        RETURN jsonb_build_object('accepted',false,'limited',true);
    END IF;
    INSERT INTO private.site_traffic_events(id,page_view_id,visitor_id,session_id,section_key,page_path,event_type,referrer_host,campaign_source,campaign_medium,campaign_name,device,maintenance)
    VALUES(event_id,view_id,visitor,session,section,page,kind,left(coalesce(p_payload->>'referrer',''),253),left(coalesce(p_payload->>'source',''),80),
        left(coalesce(p_payload->>'medium',''),80),left(coalesce(p_payload->>'campaign',''),100),
        CASE WHEN p_payload->>'device' IN ('mobile','tablet','desktop') THEN p_payload->>'device' ELSE 'other' END,NOT private.site_section_enabled(section))
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS inserted=ROW_COUNT;
    RETURN jsonb_build_object('accepted',true,'duplicate',inserted=0);
END;
$function$;
CREATE FUNCTION public.record_site_traffic(p_payload jsonb) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $function$ SELECT private.record_site_traffic(p_payload); $function$;
REVOKE ALL ON FUNCTION private.record_site_traffic(jsonb),public.record_site_traffic(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.record_site_traffic(jsonb),public.record_site_traffic(jsonb) TO anon,authenticated;

CREATE FUNCTION private.site_analytics(p_from date,p_to date,p_section text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $function$
DECLARE uid uuid:=auth.uid(); from_date date:=coalesce(p_from,(now() AT TIME ZONE 'America/Jamaica')::date-29);
    to_date date:=coalesce(p_to,(now() AT TIME ZONE 'America/Jamaica')::date); result jsonb;
BEGIN
    IF uid IS NULL OR NOT private.app_is_admin(uid) OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=uid AND email_confirmed_at IS NOT NULL) THEN
        RAISE EXCEPTION 'An active, verified administrator account is required.' USING ERRCODE='42501';
    END IF;
    IF from_date>to_date OR to_date-from_date>365 THEN RAISE EXCEPTION 'Choose a reporting range up to 366 days.'; END IF;
    IF p_section IS NOT NULL AND NOT EXISTS(SELECT 1 FROM private.site_sections WHERE key=p_section) THEN RAISE EXCEPTION 'Choose an existing section.'; END IF;
    WITH RECURSIVE selected AS (
        SELECT key FROM private.site_sections WHERE p_section IS NULL OR key=p_section
        UNION SELECT s.key FROM private.site_sections s JOIN selected p ON s.parent_key=p.key
    ), events AS MATERIALIZED (
        SELECT e.* FROM private.site_traffic_events e WHERE e.occurred_at>=from_date::timestamp AT TIME ZONE 'America/Jamaica'
        AND e.occurred_at<(to_date+1)::timestamp AT TIME ZONE 'America/Jamaica' AND e.section_key IN (SELECT key FROM selected)
    ), views AS (SELECT * FROM events WHERE event_type='page_view'),
    daily AS (
        SELECT d::date AS "day",count(e.id) FILTER(WHERE e.event_type='page_view') page_views,
            count(DISTINCT e.visitor_id) FILTER(WHERE e.event_type='page_view') visitors,
            count(DISTINCT e.session_id) FILTER(WHERE e.event_type='page_view') sessions,
            count(e.id) FILTER(WHERE e.event_type='section_view') section_views
        FROM generate_series(from_date::timestamp,to_date::timestamp,interval '1 day') d LEFT JOIN events e ON (e.occurred_at AT TIME ZONE 'America/Jamaica')::date=d::date GROUP BY d
    ), by_section AS (
        SELECT s.key,s.label,s.parent_key,count(e.id) FILTER(WHERE e.event_type='page_view') page_views,
            count(e.id) FILTER(WHERE e.event_type='section_view') section_views,count(DISTINCT e.visitor_id) visitors,count(DISTINCT e.session_id) sessions,
            count(e.id) FILTER(WHERE e.event_type NOT IN ('page_view','section_view')) interactions
        FROM private.site_sections s LEFT JOIN events e ON e.section_key=s.key WHERE s.key IN(SELECT key FROM selected) GROUP BY s.key
    ), pages AS (
        SELECT page_path,count(*) page_views,count(DISTINCT visitor_id) visitors,count(DISTINCT session_id) sessions FROM views GROUP BY page_path ORDER BY count(*) DESC,page_path LIMIT 100
    ), sources AS (
        SELECT coalesce(nullif(campaign_source,''),nullif(referrer_host,''),'Direct / unknown') source,campaign_medium medium,campaign_name campaign,
            count(*) page_views,count(DISTINCT visitor_id) visitors FROM views GROUP BY 1,2,3 ORDER BY count(*) DESC,1 LIMIT 50
    ), devices AS (SELECT device,count(*) page_views FROM views GROUP BY device),
    actions AS (SELECT event_type,count(*) total FROM events WHERE event_type NOT IN('page_view','section_view') GROUP BY event_type)
    SELECT jsonb_build_object('from',from_date,'to',to_date,'timezone','America/Jamaica','generated_at',clock_timestamp(),
        'tracking_since',(SELECT tracking_since FROM private.site_analytics_settings),
        'kpis',jsonb_build_object('page_views',(SELECT count(*) FROM views),'visitors',(SELECT count(DISTINCT visitor_id) FROM views),
            'sessions',(SELECT count(DISTINCT session_id) FROM views),'interactions',(SELECT count(*) FROM events WHERE event_type NOT IN('page_view','section_view')),
            'section_views',(SELECT count(*) FROM events WHERE event_type='section_view'),
            'unidentified_views',(SELECT count(*) FROM views WHERE visitor_id IS NULL),'maintenance_views',(SELECT count(*) FROM views WHERE maintenance)),
        'daily',coalesce((SELECT jsonb_agg(to_jsonb(daily) ORDER BY "day") FROM daily),'[]'),
        'sections',coalesce((SELECT jsonb_agg(to_jsonb(by_section) ORDER BY page_views DESC,section_views DESC,label) FROM by_section),'[]'),
        'pages',coalesce((SELECT jsonb_agg(to_jsonb(pages) ORDER BY page_views DESC,page_path) FROM pages),'[]'),
        'sources',coalesce((SELECT jsonb_agg(to_jsonb(sources) ORDER BY page_views DESC,source) FROM sources),'[]'),
        'devices',coalesce((SELECT jsonb_agg(to_jsonb(devices) ORDER BY device) FROM devices),'[]'),
        'actions',coalesce((SELECT jsonb_agg(to_jsonb(actions) ORDER BY total DESC,event_type) FROM actions),'[]')) INTO result;
    RETURN result;
END;
$function$;
CREATE FUNCTION public.site_analytics(p_from date DEFAULT NULL,p_to date DEFAULT NULL,p_section text DEFAULT NULL) RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$ SELECT private.site_analytics(p_from,p_to,p_section); $function$;
REVOKE ALL ON FUNCTION private.site_analytics(date,date,text),public.site_analytics(date,date,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.site_analytics(date,date,text),public.site_analytics(date,date,text) TO authenticated;

NOTIFY pgrst, 'reload schema';
