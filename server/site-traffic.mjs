import {SITE_SECTIONS,publicPage,navigationSection,sectionEnabled,ACTIONS,UUID} from '../assets/usse-site-core.mjs';
import {SUPABASE_URL,SUPABASE_ANON_KEY} from '../assets/usse-public-config.mjs';

const defaults = SITE_SECTIONS.map(section => ({...section,enabled:true,message:'This section is being updated. Please check back shortly.',revision:1}));
export async function siteRpc(name, payload, fetchImpl = fetch) {
    const response = await fetchImpl(SUPABASE_URL+'/rest/v1/rpc/'+name,{
        method:'POST',headers:{apikey:SUPABASE_ANON_KEY,Authorization:'Bearer '+SUPABASE_ANON_KEY,'Content-Type':'application/json'},
        body:JSON.stringify(payload),signal:AbortSignal.timeout(6000)
    });
    if (!response.ok) throw new Error('Site service unavailable');
    return response.json();
}

export function siteConfiguration(fetchImpl = fetch) {
    let cached = null, expires = 0, pending;
    return async () => {
        if (Date.now()<expires) return cached;
        if (pending) return pending;
        pending = (async () => {
            try {
                const data = await siteRpc('site_sections',{},fetchImpl);
                if (!Array.isArray(data?.sections)) throw new Error('Invalid section settings');
                cached = defaults.map(item => ({...item,...data.sections.find(section => section.key===item.key)}));
            } catch (error) { if (!cached) throw error; /* Retain the last successfully loaded configuration. */ }
            expires = Date.now()+5000;
            return cached;
        })();
        try { return await pending; } finally { pending=null; }
    };
}

// Paused pages answer 503, so their links must not reach visitors, crawlers or
// link checkers. The browser script applies the same rule to links added later.
export function withoutPausedLinks(html, pageUrl, sections) {
    if (sections.every(section => section.enabled !== false)) return html;
    let removed = false;
    const cleaned = html.split(/(<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<!--[\s\S]*?-->)/i).map((part, index) => index % 2 ? part
        : part.replace(/<a\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, tag => {
            const href = tag.match(/\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
            if (!href) return tag;
            let target;
            try { target = new URL((href[1] ?? href[2]).replaceAll('&amp;','&'), pageUrl); } catch { return tag; }
            if (target.origin !== pageUrl.origin && target.hostname.replace(/^www\./,'') !== 'ussehub.com') return tag;
            const key = navigationSection(target, pageUrl);
            if (!key || sectionEnabled(sections, key)) return tag;
            // A link with an id is driven by page script, so give it a safe target instead.
            if (/\sid\s*=/i.test(tag)) return tag.replace(href[0], ' href="/contact"');
            removed = true;
            return tag.replace(href[0], ' data-hub-paused-link');
        })).join('');
    return removed ? cleaned.replace('</head>', '<style>[data-hub-paused-link]{display:none!important}</style></head>') : cleaned;
}

export function decoratePublicHtml(html, url, sections, {maintenance = false} = {}) {
    const page = publicPage(url);
    if (!page || !html.includes('</body>')) return html;
    const state = JSON.stringify({page,sections,maintenance}).replaceAll('<','\\u003c');
    return withoutPausedLinks(html, url, sections).replace('</body>',`<script type="application/json" id="usse-site-state">${state}</script><script type="module" src="/assets/usse-site-public.mjs?v=20261126"></script></body>`);
}

function readBody(req) {
    return new Promise((resolve,reject) => {
        let bytes=0, chunks=[];
        req.on('data',chunk => {
            bytes+=chunk.length;
            if (bytes<=4096) chunks.push(chunk);
        });
        req.on('end',() => {
            if (bytes>4096) return reject(new Error('Request too large'));
            try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
            catch { reject(new Error('Invalid request')); }
        });
        req.on('error',reject);
    });
}

export async function recordTrafficRequest(req, fetchImpl = fetch) {
    const origin = req.headers.origin;
    const host = String(req.headers.host || '');
    const local = /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/.test(host);
    if (origin !== 'https://ussehub.com' && origin !== 'https://www.ussehub.com' && !(local && origin==='http://'+host)) return 403;
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return 415;
    if (Number(req.headers['content-length'])>4096) { req.resume(); return 413; }
    try {
        const data = await readBody(req);
        if (typeof data.path!=='string' || data.path.length>300 || !data.path.startsWith('/') || data.path.startsWith('//')) return 400;
        const page = publicPage(new URL(data.path,'https://ussehub.com'));
        if (!page || !ACTIONS.includes(data.event) || !['id','page_view_id'].every(key => UUID.test(data[key] || '')) || !['visitor_id','session_id'].every(key => data[key]===null || UUID.test(data[key] || '')) || (data.visitor_id===null)!==(data.session_id===null)) return 400;
        const section = data.event==='section_view' ? SITE_SECTIONS.find(item => item.key===data.section && (item.on || item.parent)===page.section)?.key : page.section;
        if (!section) return 400;
        const hostname = value => {
            try { const url=new URL(value);return ['https:','http:'].includes(url.protocol) ? url.hostname.slice(0,253) : ''; } catch { return ''; }
        };
        await siteRpc('record_site_traffic',{p_payload:{
            id:data.id,page_view_id:data.page_view_id,visitor_id:data.visitor_id,session_id:data.session_id,
            section,path:page.path,event:data.event,referrer:hostname(data.referrer),
            source:String(data.source || '').slice(0,80),medium:String(data.medium || '').slice(0,80),campaign:String(data.campaign || '').slice(0,100),
            device:['mobile','tablet','desktop'].includes(data.device) ? data.device : 'other'
        }},fetchImpl);
        return 204;
    } catch (error) { return /Request too large/.test(error.message) ? 413 : /Invalid request/.test(error.message) ? 400 : 503; }
}

export {defaults,sectionEnabled};
