import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';

// Installs the editable contact details. Dry run by default; --validate rolls back, --apply installs.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const name = '20261230170000_editable_site_contact.sql';
const validate = process.argv.includes('--validate'), apply = process.argv.includes('--apply');
if (!validate && !apply) { console.log('Dry run. Use --validate for a rolled-back live check or --apply to install. Credential is accepted as JSON on stdin only.'); process.exit(0); }
const {token} = JSON.parse(fs.readFileSync(0,'utf8'));
if (!token) throw new Error('Management credential required on stdin.');
async function sql(query) {
    const response = await fetch('https://api.supabase.com/v1/projects/zcptuqrlovflcpqszery/database/query',{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},body:JSON.stringify({query})});
    const text = await response.text();
    if (!response.ok) throw new Error('Supabase HTTP '+response.status+' '+text.slice(0,300));
    return text ? JSON.parse(text) : null;
}
const source = fs.readFileSync(path.join(root,'supabase/migrations',name),'utf8');
const checksum = crypto.createHash('sha256').update(source).digest('hex');
const installed = await sql(`SELECT checksum FROM private.ajm_schema_migrations WHERE filename='${name}'`);
if (installed.length && installed[0].checksum !== checksum) throw new Error('Installed migration differs. Add a follow-up migration; never edit installed SQL.');
const checks = `DO $check$ BEGIN
    IF public.site_contact()->>'call' IS NULL THEN RAISE EXCEPTION 'Contact details are missing.'; END IF;
    IF has_function_privilege('anon','public.manage_site_contact(text,jsonb)','EXECUTE') OR has_table_privilege('authenticated','private.site_contact','SELECT') THEN RAISE EXCEPTION 'Contact details permissions are too broad.'; END IF;
    IF NOT has_function_privilege('anon','public.site_contact()','EXECUTE') THEN RAISE EXCEPTION 'Visitors cannot read contact details.'; END IF;
END $check$;`;
if (validate) { await sql('BEGIN;'+(installed.length ? '' : source)+checks+'ROLLBACK;'); console.log('Live check passed and rolled back. Nothing was changed.'); process.exit(0); }
if (installed.length) console.log('Already installed; checksum verified.');
else { await sql(`BEGIN;SELECT pg_advisory_xact_lock(hashtextextended('usse-site-contact',1));${source}${checks}INSERT INTO private.ajm_schema_migrations(filename,checksum) VALUES('${name}','${checksum}');COMMIT;`); console.log('Contact details installed.'); }
console.log(JSON.stringify(await sql('SELECT public.site_contact() AS contact')));
