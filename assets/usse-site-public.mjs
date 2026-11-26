import {SITE_SECTIONS,publicPage,navigationSection,sectionEnabled,browserSession} from './usse-site-core.mjs?v=20261126';

const stateElement=document.getElementById('usse-site-state');
const state=stateElement ? JSON.parse(stateElement.textContent) : null;
if (state) {
    let sections=state.sections;
    const pageUrl=new URL(location.href);
    const hiddenNodes=new Map();
    const seenSections=new Set();
    let applying=false;
    let excluded=false;
    try { excluded=localStorage.getItem('usse-analytics-exclude')==='true'; } catch {}
    const track=!excluded && navigator.doNotTrack!=='1' && !navigator.webdriver && !/bot|crawler|spider|headless|lighthouse/i.test(navigator.userAgent);
    let attribution={}, visit=null, pageViewId=crypto.randomUUID(), viewRecorded=false;
    const queue=[];
    let sending=false;
    function session() {
        let referrer='';
        try {const url=new URL(document.referrer);if(!['ussehub.com','www.ussehub.com',location.hostname].includes(url.hostname))referrer=url.origin;}catch{}
        const incoming={referrer,source:pageUrl.searchParams.get('utm_source') || '',medium:pageUrl.searchParams.get('utm_medium') || '',campaign:pageUrl.searchParams.get('utm_campaign') || ''};
        try {
            const identity=browserSession(localStorage);
            const saved=JSON.parse(localStorage.getItem('usse-visit'));
            if(identity && saved?.id===identity.session){
                if(!saved.attribution){saved.attribution=incoming;localStorage.setItem('usse-visit',JSON.stringify(saved));}
                attribution=saved.attribution;
            }else attribution=incoming;
            return identity;
        }catch {attribution=incoming;return null;}
    }
    function hide(node) {
        if (!hiddenNodes.has(node)) hiddenNodes.set(node,{hidden:node.hidden,display:node.style.getPropertyValue('display'),priority:node.style.getPropertyPriority('display')});
        if (!node.hidden) node.hidden=true;
        if (node.style.getPropertyValue('display')!=='none' || node.style.getPropertyPriority('display')!=='important') node.style.setProperty('display','none','important');
    }
    function restore(node) {
        const old=hiddenNodes.get(node);if (!old) return;
        node.hidden=old.hidden;
        if (old.display) node.style.setProperty('display',old.display,old.priority);else node.style.removeProperty('display');
        hiddenNodes.delete(node);
    }
    function applyAvailability() {
        if (applying) return;
        applying=true;
        const stillHidden=new Set();
        for (const item of SITE_SECTIONS.filter(item=>(item.on || item.parent)===state.page.section && item.selector)) {
            for (const node of document.querySelectorAll(item.selector)) {
                if (!sectionEnabled(sections,item.key)) {hide(node);stillHidden.add(node);}
                else restore(node);
            }
        }
        for (const link of document.querySelectorAll('a[href]')) {
            let url;try {url=new URL(link.getAttribute('href'),location.href);}catch {continue;}
            if (url.origin!==location.origin) continue;
            const key=navigationSection(url,pageUrl);
            if (key && !sectionEnabled(sections,key)) {
                // Remove an entire enterprise card when its only action leads into a paused page.
                const card=link.closest('.branch-card,.subsidiary-card');
                const node=card || link;hide(node);stillHidden.add(node);
            } else restore(link);
        }
        for (const node of [...hiddenNodes.keys()]) if (!stillHidden.has(node)) restore(node);
        applying=false;
    }
    let scheduled=false;
    function scheduleAvailability() {
        if (scheduled) return;scheduled=true;
        requestAnimationFrame(()=>{scheduled=false;applyAvailability();observeSections();});
    }
    const observer=new MutationObserver(records=>{
        if (records.some(record=>record.type==='childList' || record.attributeName==='style' || record.attributeName==='hidden')) scheduleAvailability();
    });
    applyAvailability();
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['style','hidden']});

    function makeEvent(event,section=state.page.section) {
        const width=window.innerWidth;
        return {id:event==='page_view' ? pageViewId : crypto.randomUUID(),page_view_id:pageViewId,
            visitor_id:visit?.visitor || null,session_id:visit?.session || null,event,section,path:state.page.path,
            ...attribution,device:width<768?'mobile':width<1024?'tablet':'desktop'};
    }
    async function flush() {
        if (sending) return;sending=true;
        try {
            while (queue.length) {
                const item=queue[0];let sent=false;
                for (let attempt=0;attempt<3;attempt++) {
                    try {
                        const response=await fetch('/api/site-traffic',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(item),keepalive:true});
                        if (response.ok) {sent=true;break;}
                        if (response.status<500) break;
                    } catch {}
                    await new Promise(resolve=>setTimeout(resolve,250*(attempt+1)));
                }
                queue.shift();
                if (!sent && document.visibilityState==='hidden') break;
            }
        } finally {sending=false;}
    }
    function emit(event,section=state.page.section) {
        if (!track || document.visibilityState==='hidden') return;
        const next=session();
        if (viewRecorded && next?.session!==visit?.session) {pageViewId=crypto.randomUUID();viewRecorded=false;seenSections.clear();}
        visit=next;
        if (!viewRecorded) {viewRecorded=true;queue.push(makeEvent('page_view'));}
        if (event!=='page_view') queue.push(makeEvent(event,section));
        flush();
    }
    const sectionObserver=typeof IntersectionObserver==='function' ? new IntersectionObserver(entries=>{
        for (const entry of entries) {
            const key=entry.target.dataset.usseTrafficSection;
            if (document.visibilityState==='visible' && entry.isIntersecting && entry.intersectionRect.height>=Math.min(150,entry.boundingClientRect.height*.25,window.innerHeight*.25) && sectionEnabled(sections,key) && !seenSections.has(key)) {
                seenSections.add(key);emit('section_view',key);
            }
        }
    },{threshold:[0,.01,.25]}) : null;
    const observedNodes=new WeakSet();
    function observeSections() {
        if (!track || !sectionObserver) return;
        for (const item of SITE_SECTIONS.filter(item=>(item.on || item.parent)===state.page.section && item.selector)) {
            for (const node of document.querySelectorAll(item.selector)) {
                if (observedNodes.has(node)) continue;
                node.dataset.usseTrafficSection=item.key;observedNodes.add(node);sectionObserver.observe(node);
            }
        }
    }
    emit('page_view');observeSections();
    function resumeSections(){
        emit('page_view');
        for(const node of document.querySelectorAll('[data-usse-traffic-section]')){sectionObserver?.unobserve(node);sectionObserver?.observe(node);}
    }
    document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')resumeSections();});
    window.addEventListener('pageshow',event=>{if(event.persisted){pageViewId=crypto.randomUUID();viewRecorded=false;seenSections.clear();resumeSections();}});
    document.addEventListener('click',event=>{
        const target=event.target.closest('a,button');if(!target) return;
        if (target.matches('[data-share-flyer],[data-copy-flyer],[data-share-vacancy]')) {emit('share');return;}
        const href=target.getAttribute('href');if(!href) return;
        if (/^(mailto:|tel:)|wa\.me|api\.whatsapp\.com|web\.whatsapp\.com/i.test(href)) {emit('contact');return;}
        if (/facebook\.com\/sharer|twitter\.com\/intent|linkedin\.com\/sharing|t\.me\/share/i.test(href)) {emit('share');return;}
        let url;try {url=new URL(href,location.href);}catch{return;}
        if (['http:','https:'].includes(url.protocol) && url.origin!==location.origin) emit('outbound');
        else if (url.hash==='#apply') emit('apply');
    },true);
    document.addEventListener('submit',event=>{
        if (/search|filter/.test(event.target.id)) emit('search');
        else if (/application/.test(event.target.id)) emit('apply');
        else if (/contact|consult/.test(event.target.id)) emit('contact');
    },true);
    setInterval(async()=>{
        if(document.visibilityState!=='visible')return;
        try {
            const response=await fetch('/api/site-sections',{cache:'no-store'});
            if(response.ok){const next=await response.json();if(Array.isArray(next.sections)){sections=next.sections;if(sectionEnabled(sections,state.page.section)===Boolean(state.maintenance)){location.reload();return;}applyAvailability();}}
        } catch {}
    },30000);
}
