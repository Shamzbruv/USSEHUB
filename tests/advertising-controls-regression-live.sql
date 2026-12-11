-- Run only within a rolled-back transaction/savepoint.
DO $checks$
DECLARE uid uuid;cat text;value jsonb;before_rows jsonb;r jsonb;added text:='Rolled-back ad verification '||gen_random_uuid()::text;enabled_before jsonb;traffic_before bigint;
BEGIN
 SELECT p.id INTO uid FROM public.profiles p JOIN auth.users u ON u.id=p.id WHERE p.role='admin' AND p.account_status='active' AND u.email_confirmed_at IS NOT NULL ORDER BY p.id LIMIT 1;
 PERFORM set_config('request.jwt.claim.sub',uid::text,true);
 SELECT jsonb_agg(jsonb_build_object('id',id,'category',category,'segment',segment)) INTO before_rows FROM public.marketplace_flyers;
 SELECT kv.key,kv.value INTO cat,value FROM jsonb_each(public.business_taxonomy()->'marketplace') kv LIMIT 1;
 IF cat IS NULL THEN RAISE EXCEPTION 'Marketplace catalogue is unavailable';END IF;
 r:=public.manage_business_taxonomy('remove','marketplace',ARRAY[cat],value);
 IF(public.business_taxonomy()->'marketplace') ? cat THEN RAISE EXCEPTION 'Removed choice remains in new forms';END IF;
 IF(SELECT jsonb_agg(jsonb_build_object('id',id,'category',category,'segment',segment)) FROM public.marketplace_flyers) IS DISTINCT FROM before_rows THEN RAISE EXCEPTION 'Existing classifications changed';END IF;
 PERFORM public.manage_business_taxonomy('restore','marketplace',ARRAY[cat]);
 IF NOT(public.business_taxonomy()->'marketplace') ? cat THEN RAISE EXCEPTION 'Choice restoration failed';END IF;
 PERFORM public.add_business_taxonomy_entry('marketplace','{}',added);
 IF NOT(public.business_taxonomy()->'marketplace') ? added THEN RAISE EXCEPTION 'New category did not reach public forms';END IF;
END;
$checks$;
