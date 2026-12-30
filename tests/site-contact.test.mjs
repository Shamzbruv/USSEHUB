import assert from 'node:assert/strict';
import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {DEFAULT_CONTACT,applyContact,contactDigits,displayNumber,validContact,validNumber} from '../assets/usse-contact-core.mjs';
import {defaults} from '../server/site-traffic.mjs';
import {createSiteServer} from '../server.mjs';

// Number handling shared by the server and the admin screen.
assert.equal(contactDigits('(876) 555-0100'),'18765550100');
assert.equal(contactDigits('+1 876 555 0100'),'18765550100');
assert.equal(contactDigits('+44 20 7946 0958'),'442079460958');
assert.equal(displayNumber('18765550100'),'876-555-0100');
assert.equal(displayNumber('442079460958'),'+442079460958');
for (const bad of ['','555-0100','1876555','0'.repeat(11)]) assert(!validNumber(contactDigits(bad)),bad);
assert(!validContact({...DEFAULT_CONTACT,email:'a"b@example.com'}));
assert(!validContact(null));
// Swapping call and WhatsApp must not replace a value twice.
const swapped = applyContact('<head></head>tel:18765378173 wa.me/18764271661',{call:'18764271661',whatsapp:'18765378173',email:'info@ussehub.com'});
assert(swapped.includes('tel:18764271661 wa.me/18765378173'));

// Permissions, validation and conflicts in the database.
const admin = crypto.randomUUID(), member = crypto.randomUUID(), unverified = crypto.randomUUID();
const db = new PGlite();
await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE SCHEMA auth;CREATE SCHEMA private;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$SELECT nullif(current_setting('test.uid',true),'')::uuid$$;
CREATE TABLE profiles(id uuid PRIMARY KEY,role text,account_status text);
CREATE TABLE auth.users(id uuid PRIMARY KEY,email_confirmed_at timestamptz);
CREATE FUNCTION private.app_is_admin(uid uuid) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=uid AND role='admin' AND account_status='active')$$;
GRANT USAGE ON SCHEMA auth,public,private TO anon,authenticated;`);
await db.query("INSERT INTO profiles VALUES($1,'admin','active'),($2,'member','active'),($3,'admin','active')",[admin,member,unverified]);
await db.query('INSERT INTO auth.users VALUES($1,now()),($2,now()),($3,null)',[admin,member,unverified]);
await db.exec(fs.readFileSync('supabase/migrations/20261230170000_editable_site_contact.sql','utf8'));
const as = (uid = '',role = 'authenticated') => db.exec(`RESET ROLE;SELECT set_config('test.uid','${uid}',false);SET ROLE ${role};`);
const manage = async (action = 'list',payload = {}) => (await db.query('SELECT manage_site_contact($1,$2) r',[action,payload])).rows[0].r;
const read = async () => (await db.query('SELECT site_contact() r')).rows[0].r;
await as('','anon');
assert.deepEqual(await read(),DEFAULT_CONTACT,'the migration must start from the details already on the site');
await assert.rejects(manage(),/permission denied/);
await assert.rejects(db.query('SELECT * FROM private.site_contact'),/permission denied/);
for (const uid of [member,unverified]) { await as(uid); await assert.rejects(manage('update',{...DEFAULT_CONTACT,revision:1}),/administrator/); }
await as(admin);
const change = {call:'(876) 555-0100',whatsapp:'+1 876 555 0101',email:' Hello@Example.com ',revision:1};
const updated = await manage('update',change);
assert.deepEqual([updated.call,updated.whatsapp,updated.email,updated.revision],['18765550100','18765550101','hello@example.com',2]);
assert.equal((await manage('update',change)).revision,2,'a retry must not count as a second change');
await assert.rejects(manage('update',{...change,call:'8765550199'}),/Someone else changed/);
for (const [bad,message] of [[{call:'555-0100'},/calling number/],[{whatsapp:''},/WhatsApp number/],[{email:'x"><script>@example.com'},/valid email/],[{call:'+18765550'},/calling number/]]) {
    await assert.rejects(manage('update',{...change,revision:2,...bad}),message);
}
await assert.rejects(manage('delete'),/list or update/);
await as('','anon');
const contact = await read();
assert.deepEqual(contact,{call:'18765550100',whatsapp:'18765550101',email:'hello@example.com'});

// Every public page must show the saved details, and survive the service failing.
let mode = 'saved';
const fetchImpl = async url => {
    if (String(url).endsWith('/site_sections')) return Response.json({sections:defaults});
    if (String(url).endsWith('/site_contact')) {
        if (mode === 'down') throw new Error('offline');
        return Response.json(mode === 'invalid' ? {...contact,email:'"><script>'} : contact);
    }
    throw new Error('Unexpected request '+url);
};
const old = /8765378173|876-537-8173|8764271661|876-427-1661|info@ussehub\.com/;
const pages = ['/','/contact','/usse-consultancy.html','/ajm-aloe-jamaica','/pistol-operations-logistics.html','/ajm-advertising-hub'];
async function withServer(run) {
    const server = createSiteServer({fetchImpl});
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
    try { await run(async path => { const r = await fetch('http://127.0.0.1:'+server.address().port+path); assert.equal(r.status,200,path); return r.text(); }); }
    finally { await new Promise(resolve => server.close(resolve)); }
}
await withServer(async get => {
    for (const path of pages) {
        const html = await get(path);
        assert(!old.test(html),path+' still shows a previous contact detail');
        assert(html.includes('window.USSE_CONTACT={"call":"18765550100"'),path);
    }
    assert((await get('/contact')).includes('href="tel:+18765550100" data-usse-direct-contact>876-555-0100<'));
    assert(old.test(await get('/assets/usse-contact-core.mjs')),'source files are served unchanged');
});
for (const failure of ['down','invalid']) {
    mode = failure;
    await withServer(async get => assert((await get('/contact')).includes('876-537-8173'),failure+' must fall back to the built-in details'));
}
console.log('Site contact passed: number formats, administrator-only edits, validation, conflicts, every public page and outage fallback.');
