-- Include visible section activity when counting browsers and sessions, including child-section filters.
CREATE OR REPLACE FUNCTION private.site_analytics(p_from date,p_to date,p_section text) RETURNS jsonb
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
            count(DISTINCT e.visitor_id) visitors,
            count(DISTINCT e.session_id) sessions,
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
        'kpis',jsonb_build_object('page_views',(SELECT count(*) FROM views),'visitors',(SELECT count(DISTINCT visitor_id) FROM events),
            'sessions',(SELECT count(DISTINCT session_id) FROM events),'interactions',(SELECT count(*) FROM events WHERE event_type NOT IN('page_view','section_view')),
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

NOTIFY pgrst, 'reload schema';
