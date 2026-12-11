export const SITE_SECTIONS = [
    {key:'home',label:'USSE Home',path:'/'},
    {key:'agency',label:'AJM Agency',path:'/ajm-aloe-jamaica'},
    {key:'directory',label:'AJM Directory',path:'/ajm-advertising-hub'},
    {key:'webpages',label:'Business webpages',path:'/ajm-business-page'},
    {key:'marketplace',label:'Marketplace',path:'/marketplace'},
    {key:'jobs',label:'JobZone',path:'/jobs'},
    {key:'consultancy',label:'USSE Consultancy',path:'/usse-consultancy'},
    {key:'logistics',label:'PISTOL',path:'/pistol-operations-logistics'},
    {key:'home-branches',label:'Enterprise branches',parent:'home',selector:'#branches'},
    {key:'home-about',label:'About USSE',parent:'home',selector:'#about'},
    {key:'home-services',label:'USSE services',parent:'home',selector:'#services'},
    {key:'home-gallery',label:'USSE gallery',parent:'home',selector:'#gallery'},
    {key:'home-contact',label:'USSE contact',parent:'home',selector:'#booking'},
    {key:'agency-overview',label:'Agency overview',parent:'agency',selector:'#overview'},
    {key:'agency-services',label:'Agency services',parent:'agency',selector:'#services'},
    {key:'agency-pricing',label:'Agency pricing',parent:'agency',selector:'#pricing'},
    {key:'agency-assets',label:'Agency assets',parent:'agency',selector:'#assets'},
    {key:'agency-contact',label:'Agency contact',parent:'agency',selector:'#contact'},
    {key:'directory-browse',label:'Directory listings',parent:'directory',selector:'#featured-listings-container,#classifieds-wrapper,#classifieds-section'},
    {key:'directory-promotions',label:'Directory advertising',parent:'directory',selector:'#directory-featured-ads'},
    {key:'webpage-packages',label:'Webpage packages',parent:'webpages',selector:'#webpage-packages-modal',on:'directory'},
    {key:'marketplace-browse',label:'Marketplace posts',parent:'marketplace',selector:'#marketplace-results'},
    {key:'marketplace-promotions',label:'Marketplace advertising',parent:'marketplace',selector:'#marketplace-sponsored'},
    {key:'jobs-browse',label:'Vacancies and vacancy flyers',parent:'jobs',selector:'#job-list'},
    {key:'jobs-apply',label:'How to apply',parent:'jobs',selector:'#apply'}
];

export const PRIVATE_PAGES = new Set([
    'admin-app','admin-offline','lead-inbox','master-admin','ajm-admin-panel','ajm-ad-management',
    'ajm-marketplace-admin','ajm-marketplace-manage','ajm-jobzone-admin','ajm-jobzone-employer',
    'ajm-webpage-builder','ajm-categories','ajm-analytics','ajm-ad-preparation','referral-agreements','sign-referral-agreement'
]);
export const ACTIONS = ['page_view','section_view','contact','share','search','apply','outbound'];
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function publicPage(url) {
    const path = url.pathname.replace(/\.html$/,'').replace(/\/$/,'') || '/';
    if (PRIVATE_PAGES.has(path.slice(1)) || url.searchParams.has('preview') || url.searchParams.has('admin_preview')) return null;
    if (path === '/' || path === '/index') return {section:'home',path:'/'};
    if (['/marketplace','/ajm-marketplace'].includes(path)) {
        const id = url.searchParams.get('id');
        return {section:'marketplace',path:'/marketplace' + (UUID.test(id || '') ? '?id='+id : '')};
    }
    if (path === '/jobs' || path === '/ajm-jobzone' || path === '/post-a-job' || /^\/jobs\/[0-9a-f-]{36}(?:\/[^/]+)?$/i.test(path)) {
        const id = url.searchParams.get('job') || path.match(/^\/jobs\/([^/]+)/)?.[1];
        return {section:'jobs',path:UUID.test(id || '') ? '/jobs/'+id : path === '/post-a-job' ? path : '/jobs'};
    }
    if (path === '/ajm-business-page') {
        const id = url.searchParams.get('listing');
        return UUID.test(id || '') ? {section:'webpages',path:path+'?listing='+id} : null;
    }
    const section = SITE_SECTIONS.find(item => item.path === path);
    return section ? {section:section.key,path} : null;
}

export function sectionEnabled(sections, key) {
    const map = new Map(sections.map(section => [section.key,section]));
    let current = map.get(key);
    const seen = new Set();
    while (current) {
        if (seen.has(current.key) || current.enabled === false) return false;
        seen.add(current.key);
        current = map.get(current.parent);
    }
    return true;
}

export function navigationSection(url, currentPage) {
    if (url.searchParams.get('product') === 'webpage') return 'webpage-packages';
    if (currentPage && url.pathname === currentPage.pathname && url.hash) {
        return SITE_SECTIONS.find(item => item.selector === url.hash && (item.on || item.parent) === publicPage(currentPage)?.section)?.key;
    }
    return publicPage(url)?.section;
}

export function browserSession(storage, now = Date.now(), randomUUID = () => crypto.randomUUID()) {
    try {
        let visitor = storage.getItem('usse-visitor');
        if (!UUID.test(visitor || '')) { visitor = randomUUID(); storage.setItem('usse-visitor', visitor); }
        let session;
        try { session = JSON.parse(storage.getItem('usse-visit')); } catch {}
        if (!UUID.test(session?.id || '') || !Number.isFinite(session.lastSeen) || now-session.lastSeen>1800000 || now<session.lastSeen) {
            session = {id:randomUUID()};
        }
        session.lastSeen = now;
        storage.setItem('usse-visit',JSON.stringify(session));
        return {visitor,session:session.id};
    } catch {
        return null;
    }
}
