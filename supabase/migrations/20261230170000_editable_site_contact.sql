CREATE TABLE private.site_contact (
    id boolean PRIMARY KEY DEFAULT true CHECK (id),
    call_number text NOT NULL CHECK (call_number ~ '^[1-9][0-9]{7,14}$'),
    whatsapp_number text NOT NULL CHECK (whatsapp_number ~ '^[1-9][0-9]{7,14}$'),
    email text NOT NULL CHECK (length(email)<=254 AND email ~ '^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$'),
    revision bigint NOT NULL DEFAULT 1,
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL
);
ALTER TABLE private.site_contact ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.site_contact FROM PUBLIC,anon,authenticated;
INSERT INTO private.site_contact(call_number,whatsapp_number,email) VALUES('18765378173','18764271661','info@ussehub.com');

-- Ten digits are a Jamaican or other +1 number written without the country code.
CREATE FUNCTION private.contact_digits(p_value text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $function$
    SELECT CASE WHEN length(d)=10 AND left(trim(p_value),1)<>'+' THEN '1'||d ELSE d END
    FROM (SELECT regexp_replace(coalesce(p_value,''),'[^0-9]','','g') d) s;
$function$;

CREATE FUNCTION private.site_contact() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $function$
    SELECT jsonb_build_object('call',call_number,'whatsapp',whatsapp_number,'email',email) FROM private.site_contact;
$function$;
CREATE FUNCTION public.site_contact() RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $function$ SELECT private.site_contact(); $function$;

CREATE FUNCTION private.manage_site_contact(p_action text,p_payload jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $function$
DECLARE uid uuid:=auth.uid(); saved private.site_contact; new_call text; new_whatsapp text; new_email text;
BEGIN
    IF uid IS NULL OR NOT private.app_is_admin(uid) OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=uid AND email_confirmed_at IS NOT NULL) THEN
        RAISE EXCEPTION 'An active, verified administrator account is required.' USING ERRCODE='42501';
    END IF;
    SELECT * INTO saved FROM private.site_contact FOR UPDATE;
    IF p_action='update' THEN
        new_call:=private.contact_digits(p_payload->>'call');
        new_whatsapp:=private.contact_digits(p_payload->>'whatsapp');
        new_email:=lower(trim(coalesce(p_payload->>'email','')));
        IF new_call !~ '^[1-9][0-9]{7,14}$' OR (left(new_call,1)='1' AND length(new_call)<>11) THEN RAISE EXCEPTION 'Enter the full calling number, including the area code.'; END IF;
        IF new_whatsapp !~ '^[1-9][0-9]{7,14}$' OR (left(new_whatsapp,1)='1' AND length(new_whatsapp)<>11) THEN RAISE EXCEPTION 'Enter the full WhatsApp number, including the area code.'; END IF;
        IF length(new_email)>254 OR new_email !~ '^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$' THEN RAISE EXCEPTION 'Enter a valid email address.'; END IF;
        IF (saved.call_number,saved.whatsapp_number,saved.email) IS DISTINCT FROM (new_call,new_whatsapp,new_email) THEN
            IF saved.revision IS DISTINCT FROM (p_payload->>'revision')::bigint THEN
                RAISE EXCEPTION 'Someone else changed these details. Refresh and try again.' USING ERRCODE='40001';
            END IF;
            UPDATE private.site_contact SET call_number=new_call,whatsapp_number=new_whatsapp,email=new_email,
                revision=revision+1,updated_at=clock_timestamp(),updated_by=uid RETURNING * INTO saved;
        END IF;
    ELSIF p_action IS DISTINCT FROM 'list' THEN RAISE EXCEPTION 'Choose list or update.';
    END IF;
    RETURN jsonb_build_object('call',saved.call_number,'whatsapp',saved.whatsapp_number,'email',saved.email,'revision',saved.revision,'updated_at',saved.updated_at);
END;
$function$;
CREATE FUNCTION public.manage_site_contact(p_action text,p_payload jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $function$ SELECT private.manage_site_contact(p_action,p_payload); $function$;

REVOKE ALL ON FUNCTION private.contact_digits(text),private.site_contact(),public.site_contact(),private.manage_site_contact(text,jsonb),public.manage_site_contact(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.site_contact(),public.site_contact() TO anon,authenticated;
GRANT EXECUTE ON FUNCTION private.manage_site_contact(text,jsonb),public.manage_site_contact(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
