-- Catalogue approval extends existing verified accounts; it never changes roles,
-- listing approval, paid entitlements, existing orders or historic snapshots.
CREATE TABLE private.advertising_access (
 user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
 status text NOT NULL CHECK(status IN('pending','approved','revoked')),
 request_note text NOT NULL DEFAULT '' CHECK(length(request_note)<=1000),
 review_note text NOT NULL DEFAULT '' CHECK(length(review_note)<=1000),
 requested_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 reviewed_by uuid REFERENCES public.profiles(id),revision bigint NOT NULL DEFAULT 1
);
ALTER TABLE private.advertising_access ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.advertising_access FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.advertising_access_state(p_uid uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
DECLARE profile public.profiles; access private.advertising_access; reason text; state text;
BEGIN
 IF p_uid IS NULL THEN RETURN jsonb_build_object('state','sign_in','can_view_details',false);END IF;
 SELECT * INTO profile FROM public.profiles WHERE id=p_uid;
 IF NOT FOUND OR profile.account_status IS DISTINCT FROM 'active' THEN RETURN jsonb_build_object('state','unavailable','can_view_details',false);END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_uid AND email_confirmed_at IS NOT NULL) THEN RETURN jsonb_build_object('state','verify_email','can_view_details',false);END IF;
 SELECT * INTO access FROM private.advertising_access WHERE user_id=p_uid;
 IF private.app_is_admin(p_uid) THEN reason:='administrator';
 ELSIF access.status='revoked' THEN state:='revoked';
 ELSIF access.status='approved' THEN reason:='administrator_approval';
 ELSIF private.has_active_membership(p_uid) AND EXISTS(SELECT 1 FROM public.memberships WHERE user_id=p_uid AND status='active' AND (starts_at IS NULL OR starts_at<=now()) AND (ends_at IS NULL OR ends_at>now())) THEN reason:='active_membership';
 ELSIF EXISTS(SELECT 1 FROM public.listings WHERE owner_user_id=p_uid AND status='approved') THEN reason:='approved_business';
 ELSIF EXISTS(SELECT 1 FROM public.ad_subscriptions WHERE user_id=p_uid AND status='active' AND (expires_at IS NULL OR expires_at>now())) THEN reason:='active_advertising_entitlement';
 ELSE state:=CASE WHEN access.status='pending' THEN 'pending' ELSE 'request_access' END;
 END IF;
 RETURN jsonb_build_object('state',coalesce(state,'approved'),'can_view_details',reason IS NOT NULL,'reason',reason,'revision',coalesce(access.revision,0));
END;
$f$;
REVOKE ALL ON FUNCTION private.advertising_access_state(uuid) FROM PUBLIC,anon,authenticated;
CREATE FUNCTION private.current_advertising_access() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$ SELECT private.advertising_access_state(auth.uid());$f$;
CREATE FUNCTION public.get_advertising_access() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$ SELECT private.current_advertising_access();$f$;
CREATE FUNCTION private.can_view_advertising() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$ SELECT (private.advertising_access_state(auth.uid())->>'can_view_details')::boolean;$f$;
REVOKE ALL ON FUNCTION private.current_advertising_access(),public.get_advertising_access(),private.can_view_advertising() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.current_advertising_access(),public.get_advertising_access(),private.can_view_advertising() TO anon,authenticated;

CREATE FUNCTION private.public_ad_packages() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT jsonb_build_object('packages',coalesce(jsonb_agg(jsonb_build_object('code',code,'name',name) ORDER BY sort_order,name),'[]'))
 FROM public.ad_packages WHERE is_active AND code IS NOT NULL AND product_type IN('webpage','display_ad');
$f$;
CREATE FUNCTION public.get_public_ad_packages() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$ SELECT private.public_ad_packages();$f$;
REVOKE ALL ON FUNCTION private.public_ad_packages(),public.get_public_ad_packages() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.public_ad_packages(),public.get_public_ad_packages() TO anon,authenticated;

-- These restrictive policies also close legacy permissive SELECT/ALL policies.
CREATE POLICY "Detailed package access requires AJM approval" ON public.ad_packages AS RESTRICTIVE FOR SELECT TO anon,authenticated USING((SELECT private.can_view_advertising()));
CREATE POLICY "Detailed option access requires AJM approval" ON public.ad_package_options AS RESTRICTIVE FOR SELECT TO anon,authenticated USING((SELECT private.can_view_advertising()));
REVOKE SELECT ON public.ad_packages,public.ad_package_options FROM anon;

CREATE FUNCTION private.request_advertising_access(p_note text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE uid uuid:=auth.uid(); state jsonb;
BEGIN
 state:=private.advertising_access_state(uid);
 IF state->>'state' IN('sign_in','verify_email','unavailable') THEN RAISE EXCEPTION 'Sign in with an active, verified account to request access.' USING ERRCODE='42501';END IF;
 IF (state->>'can_view_details')::boolean OR state->>'state'='revoked' THEN RETURN state;END IF;
 IF length(trim(coalesce(p_note,''))) NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'Briefly describe your advertising enquiry in 5 to 1000 characters.';END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('ajm-ad-access:'||uid::text,1));
 INSERT INTO private.advertising_access(user_id,status,request_note) VALUES(uid,'pending',trim(p_note)) ON CONFLICT(user_id) DO NOTHING;
 RETURN private.advertising_access_state(uid);
END;
$f$;
CREATE FUNCTION public.request_advertising_access(p_note text) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $f$ SELECT private.request_advertising_access(p_note);$f$;
REVOKE ALL ON FUNCTION private.request_advertising_access(text),public.request_advertising_access(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.request_advertising_access(text),public.request_advertising_access(text) TO authenticated;

CREATE FUNCTION private.manage_advertising_access(p_action text,p_payload jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
DECLARE uid uuid:=auth.uid(); target uuid; current private.advertising_access; rev bigint;
BEGIN
 IF NOT private.app_is_admin(uid) OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=uid AND email_confirmed_at IS NOT NULL) THEN RAISE EXCEPTION 'An active, verified administrator account is required.' USING ERRCODE='42501';END IF;
 IF p_action='review' THEN
  target:=(p_payload->>'user_id')::uuid;
  IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=target) OR coalesce(p_payload->>'status','') NOT IN('approved','revoked') THEN RAISE EXCEPTION 'Choose an existing account and approve or revoke advertising access.';END IF;
  IF length(trim(coalesce(p_payload->>'note',''))) NOT BETWEEN 5 AND 1000 THEN RAISE EXCEPTION 'Add a review note between 5 and 1000 characters.';END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('ajm-ad-access:'||target::text,1));
  SELECT * INTO current FROM private.advertising_access WHERE user_id=target FOR UPDATE;rev:=coalesce(current.revision,0);
  IF current.status IS DISTINCT FROM p_payload->>'status' OR current.review_note IS DISTINCT FROM trim(p_payload->>'note') THEN
   IF rev IS DISTINCT FROM (p_payload->>'revision')::bigint THEN RAISE EXCEPTION 'This account changed. Refresh before reviewing again.' USING ERRCODE='40001';END IF;
   INSERT INTO private.advertising_access(user_id,status,review_note,reviewed_by,revision) VALUES(target,p_payload->>'status',trim(p_payload->>'note'),uid,1)
   ON CONFLICT(user_id) DO UPDATE SET status=EXCLUDED.status,review_note=EXCLUDED.review_note,reviewed_by=uid,updated_at=clock_timestamp(),revision=private.advertising_access.revision+1;
   INSERT INTO public.admin_audit_log(actor_user_id,entity_type,entity_id,action,before_state,after_state) VALUES(uid,'advertising_access',target::text,'review',to_jsonb(current),jsonb_build_object('status',p_payload->>'status','note',trim(p_payload->>'note')));
  END IF;
 ELSIF p_action IS DISTINCT FROM 'list' THEN RAISE EXCEPTION 'Choose list or review.';END IF;
 RETURN jsonb_build_object('accounts',coalesce((SELECT jsonb_agg(jsonb_build_object('user_id',p.id,'name',p.full_name,'email',p.email,'role',p.role,'access',private.advertising_access_state(p.id),'request_note',a.request_note,'review_note',a.review_note,'requested_at',a.requested_at) ORDER BY a.requested_at DESC NULLS LAST,p.created_at) FROM public.profiles p LEFT JOIN private.advertising_access a ON a.user_id=p.id),'[]'));
END;
$f$;
CREATE FUNCTION public.manage_advertising_access(p_action text,p_payload jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $f$ SELECT private.manage_advertising_access(p_action,p_payload);$f$;
REVOKE ALL ON FUNCTION private.manage_advertising_access(text,jsonb),public.manage_advertising_access(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.manage_advertising_access(text,jsonb),public.manage_advertising_access(text,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION private.ad_catalog_details()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object(
    'packages',
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'code', p.code,
          'name', p.name,
          'description', p.description,
          'product_type', p.product_type,
          'price', p.price,
          'currency', p.currency,
          'duration_days', p.duration_days,
          'placements', p.placements,
          'features', p.features,
          'webpage_tier', p.webpage_tier,
          'sort_order', p.sort_order,
          'is_orderable', (
            p.price > 0
            AND EXISTS (
              SELECT 1
              FROM public.payment_accounts pa
              WHERE pa.is_active = true
                AND pa.currency = p.currency
                AND (pa.id = p.payment_account_id OR (p.payment_account_id IS NULL AND pa.is_default = true))
            )
          ),
          'options', coalesce(
            (
              SELECT jsonb_agg(
                jsonb_build_object(
                  'id', o.id,
                  'code', o.code,
                  'name', o.name,
                  'description', o.description,
                  'price_delta', o.price_delta,
                  'duration_days_delta', o.duration_days_delta,
                  'additional_placements', o.additional_placements,
                  'features', o.features,
                  'sort_order', o.sort_order
                ) ORDER BY o.sort_order, o.name
              )
              FROM public.ad_package_options o
              WHERE o.package_id = p.id AND o.is_active = true
            ),
            '[]'::jsonb
          )
        ) ORDER BY p.sort_order, p.name
      ),
      '[]'::jsonb
    )
  )
  FROM public.ad_packages p
  WHERE p.is_active = true
    AND p.code IS NOT NULL
    AND p.product_type IN ('webpage', 'display_ad');
$function$;

REVOKE ALL ON FUNCTION private.ad_catalog_details() FROM PUBLIC,anon,authenticated;
CREATE FUNCTION private.ad_catalog_for_user() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT CASE WHEN private.can_view_advertising() THEN private.ad_catalog_details() ELSE private.public_ad_packages() END || jsonb_build_object('access',private.advertising_access_state(auth.uid()));
$f$;
CREATE OR REPLACE FUNCTION public.get_ad_catalog() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $f$ SELECT private.ad_catalog_for_user();$f$;
REVOKE ALL ON FUNCTION private.ad_catalog_for_user(),public.get_ad_catalog() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.ad_catalog_for_user(),public.get_ad_catalog() TO anon,authenticated;

CREATE OR REPLACE FUNCTION private.approved_create_ad_order(p_package_id uuid, p_listing_id uuid DEFAULT NULL::uuid, p_option_ids uuid[] DEFAULT '{}'::uuid[], p_customer_notes text DEFAULT NULL::text, p_creative jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_package public.ad_packages%ROWTYPE;
  v_account public.payment_accounts%ROWTYPE;
  v_order public.ad_orders%ROWTYPE;
  v_option_ids uuid[];
  v_option_count integer;
  v_options_price numeric(12,2);
  v_duration_delta integer;
  v_options_snapshot jsonb;
  v_placements text[];
BEGIN
  IF NOT private.can_view_advertising() THEN RAISE EXCEPTION 'AJM approval is required to view package details or create a new order.' USING ERRCODE='42501';END IF;
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication is required.' USING ERRCODE = '42501';
  END IF;

  IF p_creative IS NULL OR jsonb_typeof(p_creative) <> 'object'
     OR octet_length(p_creative::text) > 20000 THEN
    RAISE EXCEPTION 'Creative details must be a JSON object no larger than 20 KB.';
  END IF;

  SELECT * INTO v_package
  FROM public.ad_packages
  WHERE id = p_package_id
    AND is_active = true
    AND code IS NOT NULL
    AND product_type IN ('webpage', 'display_ad')
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The selected advertising package is unavailable.';
  END IF;

  IF v_package.price <= 0 THEN
    RAISE EXCEPTION 'This package is not yet priced. Contact AJM for assistance.';
  END IF;

  IF p_listing_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.listings l
    WHERE l.id = p_listing_id AND l.owner_user_id = v_uid
  ) THEN
    RAISE EXCEPTION 'The selected listing is unavailable or does not belong to you.';
  END IF;

  IF v_package.product_type = 'webpage' AND p_listing_id IS NULL THEN
    RAISE EXCEPTION 'A business listing is required for a webpage package.';
  END IF;

  SELECT * INTO v_account
  FROM public.payment_accounts pa
  WHERE pa.is_active = true
    AND pa.currency = v_package.currency
    AND (
      pa.id = v_package.payment_account_id
      OR (v_package.payment_account_id IS NULL AND pa.is_default = true)
    )
  ORDER BY (pa.id = v_package.payment_account_id) DESC, pa.sort_order, pa.created_at
  LIMIT 1
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No active bank-transfer destination is configured for this package.';
  END IF;

  SELECT coalesce(array_agg(DISTINCT option_id), '{}'::uuid[])
  INTO v_option_ids
  FROM unnest(coalesce(p_option_ids, '{}'::uuid[])) AS option_id;

  SELECT
    count(*)::integer,
    coalesce(sum(o.price_delta), 0)::numeric(12,2),
    coalesce(sum(o.duration_days_delta), 0)::integer,
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', o.id,
          'code', o.code,
          'name', o.name,
          'description', o.description,
          'price_delta', o.price_delta,
          'duration_days_delta', o.duration_days_delta,
          'additional_placements', o.additional_placements,
          'features', o.features
        ) ORDER BY o.sort_order, o.name
      ),
      '[]'::jsonb
    )
  INTO v_option_count, v_options_price, v_duration_delta, v_options_snapshot
  FROM public.ad_package_options o
  WHERE o.id = ANY(v_option_ids)
    AND o.package_id = v_package.id
    AND o.is_active = true;

  IF v_option_count <> coalesce(array_length(v_option_ids, 1), 0) THEN
    RAISE EXCEPTION 'One or more selected package options are invalid or inactive.';
  END IF;

  SELECT coalesce(array_agg(DISTINCT placement ORDER BY placement), '{}'::text[])
  INTO v_placements
  FROM (
    SELECT unnest(coalesce(v_package.placements, '{}'::text[])) AS placement
    UNION ALL
    SELECT unnest(o.additional_placements)
    FROM public.ad_package_options o
    WHERE o.id = ANY(v_option_ids)
  ) placements
  WHERE nullif(trim(placement), '') IS NOT NULL;

  IF v_package.product_type = 'display_ad' AND coalesce(array_length(v_placements, 1), 0) = 0 THEN
    RAISE EXCEPTION 'This display package has no advertising placement configured.';
  END IF;

  INSERT INTO public.ad_orders (
    order_number,
    user_id,
    listing_id,
    package_id,
    payment_account_id,
    package_code_snapshot,
    package_name_snapshot,
    package_description_snapshot,
    product_type_snapshot,
    placements_snapshot,
    currency_snapshot,
    base_price_snapshot,
    options_price_snapshot,
    total_price_snapshot,
    duration_days_snapshot,
    selected_options_snapshot,
    payment_account_snapshot,
    customer_notes,
    creative_snapshot
  ) VALUES (
    format(
      'AJM-%s-%s',
      to_char(clock_timestamp(), 'YYYYMMDD'),
      lpad(nextval('public.ad_order_number_seq')::text, 6, '0')
    ),
    v_uid,
    p_listing_id,
    v_package.id,
    v_account.id,
    v_package.code,
    v_package.name,
    v_package.description,
    v_package.product_type,
    v_placements,
    v_package.currency,
    v_package.price,
    v_options_price,
    v_package.price + v_options_price,
    v_package.duration_days + v_duration_delta,
    v_options_snapshot,
    jsonb_build_object(
      'id', v_account.id,
      'code', v_account.code,
      'label', v_account.label,
      'bank_name', v_account.bank_name,
      'account_name', v_account.account_name,
      'account_number', v_account.account_number,
      'account_type', v_account.account_type,
      'branch_name', v_account.branch_name,
      'routing_number', v_account.routing_number,
      'swift_code', v_account.swift_code,
      'currency', v_account.currency,
      'instructions', v_account.instructions
    ),
    nullif(left(trim(coalesce(p_customer_notes, '')), 4000), ''),
    p_creative
  )
  RETURNING * INTO v_order;

  PERFORM private.audit_advertising_change(
    v_uid,
    'ad_order',
    v_order.id::text,
    'customer_create_ad_order',
    NULL,
    to_jsonb(v_order) - 'payment_account_snapshot' - 'payment_proof_path'
  );
  PERFORM private.queue_order_notifications(v_order.id, 'created');

  RETURN to_jsonb(v_order);
END;
$function$;

CREATE OR REPLACE FUNCTION public.create_ad_order(p_package_id uuid,p_listing_id uuid DEFAULT NULL,p_option_ids uuid[] DEFAULT '{}',p_customer_notes text DEFAULT NULL,p_creative jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $f$ SELECT private.approved_create_ad_order(p_package_id,p_listing_id,p_option_ids,p_customer_notes,p_creative);$f$;
REVOKE ALL ON FUNCTION private.approved_create_ad_order(uuid,uuid,uuid[],text,jsonb),public.create_ad_order(uuid,uuid,uuid[],text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.approved_create_ad_order(uuid,uuid,uuid[],text,jsonb),public.create_ad_order(uuid,uuid,uuid[],text,jsonb) TO authenticated;
-- Admin-only preparation: no public submission audience or placement is enabled.
CREATE TABLE private.ad_image_preparations(
 id uuid PRIMARY KEY,owner_id uuid NOT NULL REFERENCES public.profiles(id),
 order_id uuid NOT NULL UNIQUE REFERENCES public.ad_orders(id),
 object_path text NOT NULL UNIQUE,mime text NOT NULL CHECK(mime IN('image/jpeg','image/png','image/webp')),
 file_size integer NOT NULL CHECK(file_size BETWEEN 1 AND 5242880),
 state text NOT NULL DEFAULT 'draft' CHECK(state IN('draft','submitted')),
 created_at timestamptz NOT NULL DEFAULT now(),submitted_at timestamptz
);
ALTER TABLE private.ad_image_preparations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.ad_image_preparations FROM PUBLIC,anon,authenticated;
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types) VALUES('ad-image-preparations','ad-image-preparations',false,5242880,ARRAY['image/jpeg','image/png','image/webp']);
CREATE FUNCTION private.can_access_ad_image(p_path text,p_upload boolean DEFAULT false) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $f$
 SELECT private.app_is_admin(auth.uid()) AND EXISTS(SELECT 1 FROM auth.users WHERE id=auth.uid() AND email_confirmed_at IS NOT NULL)
 AND EXISTS(SELECT 1 FROM private.ad_image_preparations d JOIN public.ad_orders o ON o.id=d.order_id WHERE d.object_path=p_path AND(NOT p_upload OR(d.owner_id=auth.uid() AND d.state='draft' AND o.status IN('pending_payment','payment_submitted'))));
$f$;
REVOKE ALL ON FUNCTION private.can_access_ad_image(text,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.can_access_ad_image(text,boolean) TO authenticated;
CREATE POLICY "Admins review prepared ad images" ON storage.objects FOR SELECT TO authenticated USING(bucket_id='ad-image-preparations' AND private.can_access_ad_image(name,false));
CREATE POLICY "Preparing admin uploads one ad image" ON storage.objects FOR INSERT TO authenticated WITH CHECK(bucket_id='ad-image-preparations' AND private.can_access_ad_image(name,true));
-- No UPDATE/DELETE policy: retries reuse the reserved object; revisions reserve a new draft.

CREATE FUNCTION private.protect_ad_image_preparation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF NEW.status='approved' AND EXISTS(SELECT 1 FROM private.ad_image_preparations WHERE order_id=NEW.id) THEN RAISE EXCEPTION 'Single-image publication is not enabled. Confirm placement and submitter eligibility before rollout.';END IF;
 RETURN NEW;
END;
$f$;
REVOKE ALL ON FUNCTION private.protect_ad_image_preparation() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER protect_ad_image_preparation BEFORE UPDATE ON public.ad_orders FOR EACH ROW EXECUTE FUNCTION private.protect_ad_image_preparation();

CREATE OR REPLACE FUNCTION public.submit_ad_creative(p_order_id uuid, p_creative jsonb, p_creative_path text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_before public.ad_orders%ROWTYPE;
  v_after public.ad_orders%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication is required.' USING ERRCODE = '42501';
  END IF;
  IF p_creative IS NULL OR jsonb_typeof(p_creative) <> 'object'
     OR octet_length(p_creative::text) > 20000 THEN
    RAISE EXCEPTION 'Creative details must be a JSON object no larger than 20 KB.';
  END IF;

  SELECT * INTO v_before
  FROM public.ad_orders
  WHERE id = p_order_id AND user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Advertising order not found.';
  END IF;
  IF v_before.status NOT IN ('pending_payment', 'payment_submitted') THEN
    RAISE EXCEPTION 'Creative changes require a new review after approval.';
  END IF;

  IF EXISTS(SELECT 1 FROM private.ad_image_preparations WHERE order_id=p_order_id) AND (
    NOT private.app_is_admin(v_uid) OR p_creative->'metadata'->>'storage_bucket' IS DISTINCT FROM 'ad-image-preparations'
    OR NOT EXISTS(SELECT 1 FROM private.ad_image_preparations WHERE order_id=p_order_id AND owner_id=v_uid AND object_path=p_creative_path)
  ) THEN RAISE EXCEPTION 'Use the administrator single-image preparation workflow.' USING ERRCODE='42501';END IF;
  IF p_creative->'metadata'->>'storage_bucket'='ad-image-preparations' AND NOT EXISTS(SELECT 1 FROM private.ad_image_preparations WHERE order_id=p_order_id AND owner_id=v_uid) THEN RAISE EXCEPTION 'Single-image preparation not found.';END IF;
  IF p_creative_path IS NOT NULL AND (
    split_part(p_creative_path, '/', 1) <> v_uid::text
    OR split_part(p_creative_path, '/', 2) <> p_order_id::text
    OR NOT EXISTS (
      SELECT 1 FROM storage.objects o
      WHERE o.bucket_id = CASE WHEN p_creative->'metadata'->>'storage_bucket'='ad-image-preparations' THEN 'ad-image-preparations' ELSE 'ad-creatives' END AND o.name = p_creative_path
    )
  ) THEN
    RAISE EXCEPTION 'Upload the creative to the private creative folder for this order first.';
  END IF;

  UPDATE public.ad_orders
  SET
    creative_snapshot = p_creative,
    creative_path = p_creative_path
  WHERE id = p_order_id
  RETURNING * INTO v_after;

  PERFORM private.audit_advertising_change(
    v_uid,
    'ad_order',
    v_after.id::text,
    'customer_submit_ad_creative',
    jsonb_build_object('creative', v_before.creative_snapshot, 'creative_path', v_before.creative_path),
    jsonb_build_object('creative', v_after.creative_snapshot, 'creative_path', v_after.creative_path)
  );

  RETURN to_jsonb(v_after);
END;
$function$;


CREATE OR REPLACE FUNCTION public.get_active_advertisements(p_placement text DEFAULT NULL::text, p_limit integer DEFAULT 12)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT jsonb_build_object(
    'advertisements', coalesce(
      jsonb_agg(to_jsonb(delivery) - 'rotation_key' ORDER BY delivery.rotation_key, delivery.id),
      '[]'::jsonb
    )
  )
  FROM (
    SELECT
      a.id,
      CASE
        WHEN l.status = 'approved'
          AND (l.expires_at IS NULL OR l.expires_at > now())
          AND (l.published_at IS NULL OR l.published_at <= now())
          THEN a.listing_id
        ELSE NULL
      END AS listing_id,
      a.placement,
      a.headline,
      a.body_text,
      a.cta_label,
      a.cta_url,
      a.creative_path,
      a.creative_metadata,
      a.starts_at,
      a.expires_at,
      p.name AS package_name,
      CASE
        WHEN l.status = 'approved'
          AND (l.expires_at IS NULL OR l.expires_at > now())
          AND (l.published_at IS NULL OR l.published_at <= now())
          THEN l.business_name
        ELSE NULL
      END AS business_name,
      md5(
        a.id::text || ':' ||
        floor(extract(epoch FROM now()) / 900)::bigint::text || ':' ||
        coalesce(p_placement, '*')
      ) AS rotation_key
    FROM public.advertisements a
    JOIN public.ad_packages p ON p.id = a.package_id
    LEFT JOIN public.listings l ON l.id = a.listing_id
    WHERE a.status = 'active' AND NOT EXISTS(SELECT 1 FROM private.ad_image_preparations d WHERE d.order_id=a.order_id)
      AND a.starts_at <= now()
      AND a.expires_at > now()
      AND (nullif(trim(p_placement), '') IS NULL OR a.placement = trim(p_placement))
      AND (
        a.placement <> 'webpage-network'
        OR (
          l.status = 'approved'
          AND (l.expires_at IS NULL OR l.expires_at > now())
          AND (l.published_at IS NULL OR l.published_at <= now())
          AND EXISTS (
            SELECT 1
            FROM public.listing_webpages w
            WHERE w.listing_id = a.listing_id
              AND w.page_status = 'published'
              AND w.promotion_enabled = true
          )
          AND EXISTS (
            SELECT 1
            FROM public.ad_subscriptions s
            JOIN public.ad_packages sp ON sp.id = s.package_id
            WHERE s.id = a.subscription_id
              AND s.status = 'active'
              AND (s.expires_at IS NULL OR s.expires_at > now())
              AND sp.is_active = true
              AND sp.product_type = 'webpage'
              AND sp.webpage_enabled = true
          )
        )
      )
    ORDER BY rotation_key, a.id
    LIMIT greatest(1, least(coalesce(p_limit, 12), 50))
  ) delivery;
$function$;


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
        'tracking_since',(SELECT tracking_since FROM private.site_analytics_settings),'first_recorded_at',(SELECT min(occurred_at) FROM private.site_traffic_events),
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


CREATE FUNCTION private.manage_single_image_ad(p_action text,p_payload jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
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
  RETURN jsonb_build_object('preparations',coalesce((SELECT jsonb_agg(to_jsonb(d)||jsonb_build_object('order',to_jsonb(o)) ORDER BY d.created_at DESC) FROM private.ad_image_preparations d JOIN public.ad_orders o ON o.id=d.order_id),'[]'));
 END IF;
 RAISE EXCEPTION 'Choose reserve, submit or list.';
END;
$f$;
CREATE FUNCTION public.manage_single_image_ad(p_action text,p_payload jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $f$ SELECT private.manage_single_image_ad(p_action,p_payload);$f$;
REVOKE ALL ON FUNCTION private.manage_single_image_ad(text,jsonb),public.manage_single_image_ad(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.manage_single_image_ad(text,jsonb),public.manage_single_image_ad(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
-- Existing commerce administration uses this shared guard. Match the active,
-- verified administrator requirement used by the newer AJM workspaces.
CREATE OR REPLACE FUNCTION private.require_admin(p_uid uuid DEFAULT auth.uid()) RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $f$
BEGIN
 IF p_uid IS NULL OR NOT private.app_is_admin(p_uid) OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_uid AND email_confirmed_at IS NOT NULL) THEN RAISE EXCEPTION 'An active, verified administrator account is required.' USING ERRCODE='42501';END IF;
END;
$f$;
REVOKE ALL ON FUNCTION private.require_admin(uuid) FROM PUBLIC,anon,authenticated;
