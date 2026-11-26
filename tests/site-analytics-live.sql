-- Run only inside a transaction that rolls back these checks.
DO $checks$
DECLARE a uuid;m uuid;v uuid:=gen_random_uuid();s uuid:=gen_random_uuid();view_id uuid:=gen_random_uuid();event_id uuid:=gen_random_uuid();
    r jsonb;p jsonb;rev bigint;ad_count bigint;profile_count bigint;
BEGIN
    SELECT p.id INTO a FROM public.profiles p JOIN auth.users u ON u.id=p.id WHERE p.role='admin' AND p.account_status='active' AND u.email_confirmed_at IS NOT NULL ORDER BY p.id LIMIT 1;
    SELECT p.id INTO m FROM public.profiles p JOIN auth.users u ON u.id=p.id WHERE p.role<>'admin' AND p.account_status='active' AND u.email_confirmed_at IS NOT NULL ORDER BY p.id LIMIT 1;
    IF a IS NULL OR m IS NULL THEN RAISE EXCEPTION 'Verified workflow actors unavailable';END IF;
    SELECT count(*) INTO ad_count FROM public.ad_events;SELECT count(*) INTO profile_count FROM public.profiles;
    IF has_function_privilege('anon','public.site_analytics(date,date,text)','EXECUTE') OR has_function_privilege('anon','public.manage_site_sections(text,jsonb)','EXECUTE')
      OR has_table_privilege('authenticated','private.site_traffic_events','SELECT') OR has_table_privilege('anon','private.site_sections','UPDATE') THEN RAISE EXCEPTION 'Analytics privilege boundary failed';END IF;
    PERFORM set_config('request.jwt.claim.sub',m::text,true);
    BEGIN PERFORM public.manage_site_sections('list');RAISE EXCEPTION 'Member controlled sections';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
    BEGIN PERFORM public.site_analytics();RAISE EXCEPTION 'Member read analytics';EXCEPTION WHEN insufficient_privilege THEN NULL;END;
    PERFORM set_config('request.jwt.claim.sub',a::text,true);
    SELECT revision INTO rev FROM private.site_sections WHERE key='marketplace';
    r:=public.manage_site_sections('update',jsonb_build_object('key','marketplace','enabled',false,'revision',rev,'message','Rolled-back verification only.'));
    IF private.site_section_enabled('marketplace-browse') THEN RAISE EXCEPTION 'Parent switch ignored';END IF;
    r:=public.manage_site_sections('update',jsonb_build_object('key','marketplace','enabled',false,'revision',rev,'message','Rolled-back verification only.'));
    IF (SELECT revision FROM private.site_sections WHERE key='marketplace')<>rev+1 THEN RAISE EXCEPTION 'Retry changed revision';END IF;
    BEGIN PERFORM public.manage_site_sections('update',jsonb_build_object('key','marketplace','enabled',true,'revision',rev));RAISE EXCEPTION 'Stale edit accepted';EXCEPTION WHEN serialization_failure THEN NULL;END;
    p:=jsonb_build_object('id',event_id,'page_view_id',view_id,'visitor_id',v,'session_id',s,'section','marketplace','path','/marketplace','event','page_view','device','mobile');
    PERFORM set_config('request.jwt.claim.sub','',true);
    r:=public.record_site_traffic(p);IF (r->>'duplicate')::boolean THEN RAISE EXCEPTION 'First visit lost';END IF;
    r:=public.record_site_traffic(p);IF NOT (r->>'duplicate')::boolean THEN RAISE EXCEPTION 'Retry counted twice';END IF;
    r:=public.record_site_traffic(p||jsonb_build_object('id',gen_random_uuid()));IF NOT (r->>'duplicate')::boolean THEN RAISE EXCEPTION 'View counted twice';END IF;
    BEGIN PERFORM public.record_site_traffic(p||jsonb_build_object('id',gen_random_uuid(),'path','/admin-app'));RAISE EXCEPTION 'Private path accepted';EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%Invalid traffic%' THEN RAISE;END IF;END;
    PERFORM public.record_site_traffic(p||jsonb_build_object('id',gen_random_uuid(),'event','section_view','section','marketplace-browse'));
    PERFORM public.record_site_traffic(p||jsonb_build_object('id',gen_random_uuid(),'event','share'));
    UPDATE private.site_traffic_events SET occurred_at='2099-11-26T04:59:59Z' WHERE page_view_id=view_id;
    PERFORM public.record_site_traffic(p||jsonb_build_object('id',gen_random_uuid(),'page_view_id',gen_random_uuid(),'section','jobs','path','/jobs'));
    UPDATE private.site_traffic_events SET occurred_at='2099-11-26T05:00:00Z' WHERE visitor_id=v AND page_view_id<>view_id;
    PERFORM set_config('request.jwt.claim.sub',a::text,true);
    r:=public.site_analytics('2099-11-25','2099-11-26');
    IF (r#>>'{kpis,page_views}')::int<>2 OR (r#>>'{kpis,visitors}')::int<>1 OR (r#>>'{kpis,sessions}')::int<>1 OR (r#>>'{kpis,interactions}')::int<>1 OR (r#>>'{kpis,section_views}')::int<>1 OR (r#>>'{kpis,maintenance_views}')::int<>1 THEN RAISE EXCEPTION 'Traffic totals wrong: %',r->'kpis';END IF;
    IF (r#>>'{daily,0,page_views}')::int<>1 OR (r#>>'{daily,1,page_views}')::int<>1 THEN RAISE EXCEPTION 'Jamaica date boundary failed';END IF;
    r:=public.site_analytics('2099-11-25','2099-11-26','marketplace');
    IF (r#>>'{kpis,page_views}')::int<>1 OR (r#>>'{kpis,section_views}')::int<>1 THEN RAISE EXCEPTION 'Section range failed';END IF;
    r:=public.site_analytics('2099-11-25','2099-11-26','marketplace-browse');
    IF (r#>>'{kpis,visitors}')::int<>1 OR (r#>>'{kpis,sessions}')::int<>1 THEN RAISE EXCEPTION 'Child-section unique totals failed';END IF;
    IF (SELECT count(*) FROM public.ad_events)<>ad_count OR (SELECT count(*) FROM public.profiles)<>profile_count THEN RAISE EXCEPTION 'Existing reports or accounts changed';END IF;
END;
$checks$;
