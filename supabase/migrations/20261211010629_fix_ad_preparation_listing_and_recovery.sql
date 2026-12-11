-- Use distinct query aliases: d is a PL/pgSQL draft record and o is an order JSON variable.
-- Replacing only the function preserves existing orders, private images and grants.
CREATE OR REPLACE FUNCTION private.manage_single_image_ad(p_action text,p_payload jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE uid uuid:=auth.uid();d private.ad_image_preparations;request_id uuid;pkg public.ad_packages;o jsonb;path text;ext text;mime text;size integer;creative jsonb;
BEGIN
 IF NOT private.app_is_admin(uid) OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=uid AND email_confirmed_at IS NOT NULL) THEN RAISE EXCEPTION 'An active, verified administrator account is required for single-image preparation.' USING ERRCODE='42501';END IF;
 IF p_action='reserve' THEN
  request_id:=(p_payload->>'id')::uuid;mime:=p_payload->>'mime';size:=(p_payload->>'file_size')::integer;
  IF request_id IS NULL OR mime IS NULL OR mime NOT IN('image/jpeg','image/png','image/webp') OR size IS NULL OR size NOT BETWEEN 1 AND 5242880 THEN RAISE EXCEPTION 'Choose one JPG, PNG or WebP image up to 5 MB.';END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('ajm-ad-image:'||request_id::text,1));
  SELECT * INTO d FROM private.ad_image_preparations WHERE id=request_id;
  IF FOUND THEN
   IF d.owner_id<>uid OR d.mime<>mime OR d.file_size<>size OR NOT EXISTS(SELECT 1 FROM public.ad_orders WHERE id=d.order_id AND package_id=(p_payload->>'package_id')::uuid) THEN RAISE EXCEPTION 'This preparation request was already used. Start a new draft.';END IF;
   RETURN to_jsonb(d);
  END IF;
  SELECT * INTO pkg FROM public.ad_packages WHERE id=(p_payload->>'package_id')::uuid AND is_active AND product_type='display_ad';
  IF NOT FOUND THEN RAISE EXCEPTION 'Choose an existing display-ad package for the review context.';END IF;
  o:=public.create_ad_order(pkg.id,NULL,'{}','Single-image preparation only. Public placement and submitter eligibility remain unconfirmed.',jsonb_build_object('metadata',jsonb_build_object('submission_kind','single_image_preparation','storage_bucket','ad-image-preparations','publication_enabled',false)));
  ext:=CASE mime WHEN 'image/png' THEN 'png' WHEN 'image/jpeg' THEN 'jpg' ELSE 'webp' END;
  path:=uid::text||'/'||(o->>'id')||'/'||request_id::text||'.'||ext;
  INSERT INTO private.ad_image_preparations(id,owner_id,order_id,object_path,mime,file_size) VALUES(request_id,uid,(o->>'id')::uuid,path,mime,size) RETURNING * INTO d;
  RETURN to_jsonb(d);
 ELSIF p_action='submit' THEN
  SELECT * INTO d FROM private.ad_image_preparations WHERE id=(p_payload->>'id')::uuid AND owner_id=uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Your single-image draft was not found.';END IF;
  IF d.state='submitted' THEN RETURN to_jsonb(d)||jsonb_build_object('duplicate',true);END IF;
  IF length(trim(coalesce(p_payload->>'headline',''))) NOT BETWEEN 3 AND 150 OR length(trim(coalesce(p_payload->>'body_text',''))) NOT BETWEEN 3 AND 1000 THEN RAISE EXCEPTION 'Add a headline (3–150 characters) and a short description (3–1000 characters).';END IF;
  IF coalesce(p_payload->>'cta_url','') !~ '^https://[^/?#[:space:]@]+' OR p_payload->>'cta_url' ~ '^https://[^/]*@' OR length(p_payload->>'cta_url')>2000 OR p_payload->>'cta_url' ~ '[[:cntrl:][:space:]]' THEN RAISE EXCEPTION 'Use a valid HTTPS destination without credentials or spaces.';END IF;
  IF NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='ad-image-preparations' AND name=d.object_path AND metadata->>'mimetype'=d.mime AND(metadata->>'size')::bigint=d.file_size) THEN RAISE EXCEPTION 'The image upload is incomplete or does not match the reserved file.';END IF;
  creative:=jsonb_build_object('headline',trim(p_payload->>'headline'),'title',trim(p_payload->>'headline'),'body_text',trim(p_payload->>'body_text'),'cta_label','Learn more','cta_url',p_payload->>'cta_url','destination_url',p_payload->>'cta_url','media_type',d.mime,'metadata',jsonb_build_object('submission_kind','single_image_preparation','storage_bucket','ad-image-preparations','publication_enabled',false));
  PERFORM public.submit_ad_creative(d.order_id,creative,d.object_path);
  UPDATE private.ad_image_preparations SET state='submitted',submitted_at=clock_timestamp() WHERE id=d.id RETURNING * INTO d;
  RETURN to_jsonb(d);
 ELSIF p_action='list' THEN
  RETURN jsonb_build_object('preparations',coalesce((SELECT jsonb_agg(to_jsonb(prepared)||jsonb_build_object('order',to_jsonb(ad_order)) ORDER BY prepared.created_at DESC,prepared.id) FROM private.ad_image_preparations prepared JOIN public.ad_orders ad_order ON ad_order.id=prepared.order_id),'[]'));
 END IF;
 RAISE EXCEPTION 'Choose reserve, submit or list.';
END;
$f$;

NOTIFY pgrst,'reload schema';
