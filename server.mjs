import {siteConfiguration,contactConfiguration,decoratePublicHtml,recordTrafficRequest,sectionEnabled} from './server/site-traffic.mjs';
import {publicPage} from './assets/usse-site-core.mjs';
import {businessTaxonomy} from './server/business-taxonomy.mjs';
import {renderMarketplace,marketplaceImage,marketplaceVideo} from './server/marketplace.mjs';
import {applyContact} from './assets/usse-contact-core.mjs';
import http from 'node:http';import fs from 'node:fs';import path from 'node:path';import {fileURLToPath} from 'node:url';import {gzipSync,brotliCompressSync} from 'node:zlib';
import serveHandler from 'serve-handler';
import {SUPABASE_URL,SUPABASE_ANON_KEY} from './assets/usse-public-config.mjs';
import {ORIGIN,esc,jsonLd,active,head,replaceHead,shell,listCard,renderJob,sitemap,breadcrumbs,jobPath,staticPaths} from './server/seo-core.mjs';
const ROOT=path.dirname(fileURLToPath(import.meta.url)),config=JSON.parse(fs.readFileSync(path.join(ROOT,'serve.json'),'utf8')),uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const privateRoutes=new Set(['ajm-ad-preparation','ajm-analytics','ajm-categories','admin-app','admin-offline','lead-inbox','master-admin','ajm-admin-panel','ajm-ad-management','ajm-marketplace-admin','ajm-marketplace-manage','ajm-jobzone-admin','ajm-jobzone-employer','ajm-webpage-builder','referral-agreements','sign-referral-agreement']);
const contactPages=new Set(['index.html','contact.html','usse-consultancy.html','ajm-aloe-jamaica.html','pistol-operations-logistics.html','ajm-advertising-hub.html','ajm-business-page.html']);
export function publicJobClient(fetchImpl=fetch){
 const inFlight=new Map();
 async function rpc(action,payload){const key=JSON.stringify([action,payload]);if(inFlight.has(key))return inFlight.get(key);const promise=(async()=>{const response=await fetchImpl(SUPABASE_URL+'/rest/v1/rpc/jobzone_public',{method:'POST',headers:{apikey:SUPABASE_ANON_KEY,Authorization:'Bearer '+SUPABASE_ANON_KEY,'Content-Type':'application/json'},body:JSON.stringify({p_action:action,p_payload:payload}),signal:AbortSignal.timeout(7000)});if(!response.ok)throw new Error('Public vacancy service is unavailable.');const data=await response.json();if(!Array.isArray(data?.rows)||!Number.isFinite(Number(data.total)))throw new Error('Invalid public vacancy response.');return{rows:data.rows.filter(j=>uuid.test(j.id)&&active(j)).map(j=>Object.fromEntries(['id','company_name','title','industry','department','location','employment_type','work_mode','description','requirements','salary_text','closes_at','created_at','updated_at','promoted','application_email','application_url','post_kind','flyer_path','flyer_deadline_known'].filter(k=>j[k]!==undefined).map(k=>[k,j[k]]))),total:Math.max(0,Number(data.total))};})();inFlight.set(key,promise);try{return await promise;}finally{inFlight.delete(key);}}
 return{browse:payload=>rpc('browse',payload),detail:async id=>(await rpc('detail',{id})).rows[0]||null};
}
function send(req,res,status,body,type='text/html; charset=utf-8',headers={}){if(typeof body==='string'&&type.startsWith('text/html')&&req.siteSections)body=decoratePublicHtml(body,req.siteUrl,req.siteSections,{maintenance:status===503&&req.sectionPaused});if(typeof body==='string'&&type.startsWith('application/xml')&&req.siteSections)body=body.replace(/<url>[\s\S]*?<\/url>/g,entry=>{const match=entry.match(/<loc>([^<]+)<\/loc>/);const page=match&&publicPage(new URL(match[1]));return page&&!sectionEnabled(req.siteSections,page.section)?'':entry;});let bytes=Buffer.isBuffer(body)?body:Buffer.from(body);res.statusCode=status;res.setHeader('Content-Type',type);res.setHeader('Cache-Control','no-cache');for(const[k,v]of Object.entries(headers))res.setHeader(k,v);if(req.method!=='HEAD'&&bytes.length>1200&&/text\/|json|xml/.test(type)){const accept=req.headers['accept-encoding']||'';if(/\bbr\b/.test(accept)){bytes=brotliCompressSync(bytes);res.setHeader('Content-Encoding','br');}else if(/\bgzip\b/.test(accept)){bytes=gzipSync(bytes);res.setHeader('Content-Encoding','gzip');}res.setHeader('Vary','Accept-Encoding');}res.setHeader('Content-Length',bytes.length);res.end(req.method==='HEAD'?undefined:bytes);}
function redirect(req,res,target){res.statusCode=308;res.setHeader('Location',target);res.setHeader('Cache-Control','public,max-age=300');res.end();}
function errorPage(title,message){return shell(`<section class="market-card"><h1>${esc(title)}</h1><p>${esc(message)}</p><a class="button primary" href="/jobs">Browse current jobs →</a></section>`,head({title:title+' | USSE Hub',description:message,path:'/jobs',noindex:true}));}
function postJobPage(){const title='Post a Job or Vacancy Flyer in Jamaica | USSE Hub JobZone',description='Advertise a vacancy in Jamaica with AJM JobZone. Post a detailed job or upload a vacancy flyer, then manage applications through the employer workspace.';return shell(`<nav class="seo-breadcrumb"><a href="/">USSE Hub</a> › <a href="/jobs">JobZone</a> › Employers</nav><section class="market-hero"><span class="market-eyebrow">FOR EMPLOYERS &amp; VACANCY PUBLISHERS</span><h1>Your next hire.<br><em>Starts with a clear opportunity.</em></h1><p>Post a job in Jamaica, share an existing vacancy flyer and connect with people looking for their next role.</p><div class="market-actions"><a class="button" href="/ajm-jobzone-employer">Open the employer workspace →</a><a class="button" href="/jobs">Explore JobZone</a></div></section><section class="market-grid"><article class="market-card"><h2>Post a detailed vacancy</h2><p>Add your employer name, role, location, work arrangement, responsibilities, requirements and closing date. Submit your vacancy for review before it appears publicly.</p><p>Applicants use their confirmed account email. Their application register is private to the posting employer.</p></article><article class="market-card"><h2>Already have a vacancy flyer?</h2><p>Upload a JPG, PNG or WebP image, drag it into the flyer area, or paste a copied picture. Add a title and employer name, plus any advertiser contact details or application link.</p><p>Shared flyers direct applicants to the original advertiser. You can save a draft and share the published JobZone link.</p></article><article class="market-card"><h2>Standard posting is free</h2><p>There is no charge for standard vacancy posting or applying through JobZone. Employers can request optional paid advertising through AJM’s existing packages.</p></article><article class="market-card"><h2>Keep opportunities current</h2><p>Set a genuine closing date, update your vacancy when details change, and close it when applications end. Shared flyers without a stated deadline show their listing display period separately.</p></article></section><section class="market-card"><h2>Before you post</h2><p>Have the employer name, vacancy title, application instructions and closing date ready. For detailed vacancies, include the actual work location and country, responsibilities and qualifications so candidates can assess the opportunity.</p><a class="button primary" href="/ajm-jobzone-employer">Post a vacancy or flyer →</a></section>`,head({title,description,path:'/post-a-job',schemas:[breadcrumbs([['USSE Hub','/'],['Jobs in Jamaica','/jobs'],['Post a job','/post-a-job']])]}));}
export function createSiteServer({jobs=publicJobClient(),fetchImpl=fetch,root=ROOT}={}){
 const template=fs.readFileSync(path.join(root,'ajm-jobzone.html'),'utf8');
 const getSections=siteConfiguration(fetchImpl),getContact=contactConfiguration(fetchImpl);
 return http.createServer(async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');res.setHeader('X-Frame-Options','SAMEORIGIN');
  let url,pathname;try{url=new URL(req.url,ORIGIN);pathname=decodeURIComponent(url.pathname);}catch{return send(req,res,400,'Invalid URL','text/plain; charset=utf-8');}
  if(pathname.includes('\\')||pathname.includes('\0')||pathname.split('/').some(s=>s==='..'||s.startsWith('.')))return send(req,res,404,'Not found','text/plain; charset=utf-8');
  if(pathname==='/api/site-traffic'){
   if(req.method!=='POST'){res.setHeader('Allow','POST');return send(req,res,405,'Method not allowed','text/plain');}
   const status=await recordTrafficRequest(req,fetchImpl);return send(req,res,status,'','text/plain',{'Cache-Control':'no-store'});
  }
  if(!['GET','HEAD'].includes(req.method)){res.setHeader('Allow','GET, HEAD');return send(req,res,405,'Method not allowed','text/plain; charset=utf-8');}
  if(String(req.headers.host||'').toLowerCase().replace(/:\d+$/,'')==='www.ussehub.com')return redirect(req,res,ORIGIN+url.pathname+url.search);
  if(/^\/(?:node_modules|server|scripts|tests|supabase)(?:\/|$)/.test(pathname)||/\.(?:sql|toml|pdf|lock)$/.test(pathname)||/\/(?:package(?:-lock)?\.json|serve\.json|server\.mjs)$/.test(pathname)||/\.mjs$/.test(pathname)&&!pathname.startsWith('/assets/'))return send(req,res,404,'Not found','text/plain; charset=utf-8');
  try{
   if(pathname==='/api/site-sections')return send(req,res,200,JSON.stringify({sections:await getSections()}),'application/json; charset=utf-8',{'Cache-Control':'no-store'});
   const pageInfo=publicPage(url);
   if(pageInfo || pathname.startsWith('/sitemap')){
    req.siteUrl=url;req.siteSections=await getSections();
    if(pageInfo&&!sectionEnabled(req.siteSections,pageInfo.section)){
     req.sectionPaused=true;
     const item=req.siteSections.find(s=>s.key===pageInfo.section);
     const message=item?.message||'This section is being updated. Please check back shortly.';
     return send(req,res,503,shell(`<section class="market-card"><h1>${esc(item?.label||'Section')} is being updated</h1><p>${esc(message)}</p><a class="button" href="/">USSE Home</a></section>`,head({title:'Section update | USSE Hub',description:message,path:url.pathname,noindex:true})),'text/html; charset=utf-8',{'Retry-After':'300','Cache-Control':'no-store','X-Robots-Tag':'noindex,nofollow'});
    }
   }
   if (pathname === '/business-taxonomy.json') {
    return send(req, res, 200, JSON.stringify(await businessTaxonomy(fetchImpl)), 'application/json; charset=utf-8', {'Cache-Control': 'no-store'});
   }
   if (pathname === '/taxonomy.js') {
    const taxonomy = await businessTaxonomy(fetchImpl);
    const source = fs.readFileSync(path.join(root, 'taxonomy.js'), 'utf8')
     .replace('// live taxonomy additions', () => 'for (const key of Object.keys(TAXONOMY)) delete TAXONOMY[key]; Object.assign(TAXONOMY, ' + jsonLd(taxonomy.directory) + ');');
    return send(req, res, 200, source, 'text/javascript; charset=utf-8', {'Cache-Control': 'no-store'});
   }
   if(['/marketplace','/ajm-marketplace','/ajm-marketplace.html'].includes(pathname)){
    if(pathname!=='/marketplace')return redirect(req,res,'/marketplace'+url.search);
    const page=await renderMarketplace(url,root,fetchImpl);return send(req,res,page.status,page.body,'text/html; charset=utf-8',{'Cache-Control':'no-store','X-Robots-Tag':page.status!==200||page.noindex?'noindex,follow':'index,follow'});
   }
   const flyerMatch=pathname.match(/^\/marketplace\/flyers\/([^/]+)$/);if(flyerMatch){const image=await marketplaceImage(flyerMatch[1],fetchImpl);return image?send(req,res,200,image.body,image.type,{'Cache-Control':'no-store'}):send(req,res,404,'Flyer no longer available','text/plain; charset=utf-8');}
   const miniAdMatch = pathname.match(/^\/marketplace\/videos\/([^/]+)$/);
   if (miniAdMatch) {
    const videoUrl = await marketplaceVideo(miniAdMatch[1], fetchImpl);
    return videoUrl
     ? send(req, res, 307, '', 'text/plain', { Location: videoUrl, 'Cache-Control': 'no-store' })
     : send(req, res, 404, 'Mini-ad no longer available', 'text/plain');
   }
   if(pathname==='/post-a-job')return send(req,res,200,postJobPage());
   if(['/jobs','/ajm-jobzone','/ajm-jobzone.html'].includes(pathname)){
    if(url.searchParams.has('job')){const id=url.searchParams.get('job');if(!uuid.test(id))return send(req,res,404,errorPage('Vacancy not found','This vacancy link is not valid.'));const job=await jobs.detail(id);if(!job)return send(req,res,404,errorPage('Vacancy no longer available','This vacancy may have closed or expired. Explore the current opportunities.'));return redirect(req,res,jobPath(job));}
    const page=Math.max(1,Math.min(4000,Math.floor(Number(url.searchParams.get('page'))||1))),filters={offset:(page-1)*25};for(const name of ['search','industry','department','employment_type'])if(url.searchParams.get(name))filters[name]=url.searchParams.get(name).slice(0,100);
    const data=await jobs.browse(filters),canonical='/jobs'+(page>1?'?page='+page:''),filtered=Object.keys(filters).length>1;
    if(page>1&&(!data.total||filters.offset>=data.total))return send(req,res,404,errorPage('No vacancies on this page','Return to the current jobs list to find available opportunities.'));
    const schema={'@context':'https://schema.org','@type':'CollectionPage',name:'Jobs in Jamaica — AJM JobZone',url:ORIGIN+canonical,description:'Current employer vacancies and shared job flyers in Jamaica.',mainEntity:{'@type':'ItemList',itemListElement:data.rows.map((j,i)=>({'@type':'ListItem',position:filters.offset+i+1,name:j.title,url:ORIGIN+jobPath(j)}))}};
    let html=replaceHead(template,head({title:'Jobs in Jamaica & Vacancy Flyers | USSE Hub JobZone'+(page>1?' — Page '+page:''),description:'Browse jobs in Jamaica and shared vacancy flyers on AJM JobZone. Find employer opportunities, check how to apply, or post your vacancy through USSE Hub.',path:canonical,noindex:filtered,schemas:[schema,breadcrumbs([['USSE Hub','/'],['Jobs in Jamaica','/jobs']])]}));
    html=html.replace('<div id="job-list" class="market-grid"></div>','<div id="job-list" class="market-grid">'+(data.rows.length?data.rows.map(listCard).join(''):'<div class="market-empty"><h3>No current vacancies in this view.</h3><p>New opportunities will appear here as employers publish them. You can browse the business directory or return for the latest vacancies.</p><a href="/post-a-job">Have a vacancy to share?</a></div>')+'</div>');
    const pagination=delta=>{const query=new URLSearchParams(url.searchParams);query.set('page',String(page+delta));return '/jobs?'+query.toString();};
    const nav='<nav class="seo-pagination" aria-label="Vacancy pages">'+(page>1?`<a href="${esc(pagination(-1))}">← Previous vacancies</a>`:'')+(filters.offset+25<data.total?`<a href="${esc(pagination(1))}">More vacancies →</a>`:'')+'</nav>';
    html=html.replace('</main>',nav+'<section class="market-card seo-job-intro"><h2>Find your next opportunity in Jamaica</h2><p>Explore employer vacancies and shared job flyers across hospitality, tourism, retail, restaurants and business operations. Read the role details, work location, requirements and closing date before applying.</p><p>Detailed vacancies accept applications privately through the posting employer’s workspace. For shared flyers, follow the original advertiser’s email, link or instructions. Standard applications are free.</p><div class="market-actions"><a class="button" href="/post-a-job">Post a job in Jamaica</a><a class="button" href="/ajm-advertising-hub">Explore Jamaican businesses</a></div></section></main>');
    html=html.replace('</main>','<script id="job-public-state" type="application/json">'+jsonLd(data)+'</script></main>');
    return send(req,res,200,html,'text/html; charset=utf-8',{'X-Robots-Tag':filtered?'noindex,follow':'index,follow'});
   }
   const match=pathname.match(/^\/jobs\/([^/]+)(?:\/([^/]+))?(\/flyer)?$/);
   if(match){const id=match[1];if(!uuid.test(id))return send(req,res,404,errorPage('Vacancy not found','Browse the current JobZone opportunities.'));const job=await jobs.detail(id);if(!job||!active(job))return send(req,res,404,errorPage('Vacancy no longer available','This vacancy may have closed or expired. Explore the current opportunities.'));
    if(match[3]||match[2]==='flyer'){
     if(job.post_kind!=='flyer'||!job.flyer_path||!/^[a-f0-9-]{36}\/[a-f0-9-]{36}\.(?:png|jpg|webp)$/i.test(job.flyer_path))return send(req,res,404,'Flyer not available','text/plain; charset=utf-8');
     const signed=await fetchImpl(SUPABASE_URL+'/storage/v1/object/sign/jobzone-vacancy-flyers/'+job.flyer_path,{method:'POST',headers:{apikey:SUPABASE_ANON_KEY,Authorization:'Bearer '+SUPABASE_ANON_KEY,'Content-Type':'application/json'},body:JSON.stringify({expiresIn:60}),signal:AbortSignal.timeout(7000)});if(!signed.ok)throw new Error('Flyer unavailable');const data=await signed.json();if(typeof data.signedURL!=='string'||!data.signedURL.startsWith('/object/sign/jobzone-vacancy-flyers/'))throw new Error('Invalid flyer target');const target=new URL('/storage/v1'+data.signedURL,SUPABASE_URL);if(target.origin!==SUPABASE_URL||!target.pathname.startsWith('/storage/v1/object/sign/jobzone-vacancy-flyers/'))throw new Error('Invalid flyer target');
     const image=await fetchImpl(target,{redirect:'error',signal:AbortSignal.timeout(7000)}),type=(image.headers.get('content-type')||'').split(';')[0];if(!image.ok||!['image/jpeg','image/png','image/webp'].includes(type)||Number(image.headers.get('content-length'))>5242880)throw new Error('Invalid flyer image');const bytes=Buffer.from(await image.arrayBuffer());if(bytes.length>5242880)throw new Error('Oversized flyer');return send(req,res,200,bytes,type,{'Cache-Control':'public,max-age=60'});
    }
    if(pathname!==jobPath(job))return redirect(req,res,jobPath(job));return send(req,res,200,renderJob(job),'text/html; charset=utf-8',{'Cache-Control':'no-store'});
   }
   if(pathname==='/sitemap.xml'){const data=sectionEnabled(req.siteSections,'jobs')?await jobs.browse({offset:0}):{total:0};let count=Math.max(0,Math.ceil(data.total/25));if(count>4000)throw new Error('Sitemap partition limit');return send(req,res,200,'<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>'+ORIGIN+'/sitemaps/pages.xml</loc></sitemap>'+Array.from({length:count},(_,i)=>'<sitemap><loc>'+ORIGIN+'/sitemaps/jobs-'+(i+1)+'.xml</loc></sitemap>').join('')+'</sitemapindex>','application/xml; charset=utf-8');}
   if(pathname==='/sitemaps/pages.xml')return send(req,res,200,sitemap([]),'application/xml; charset=utf-8');
   const map=pathname.match(/^\/sitemaps\/jobs-([1-9]\d*)\.xml$/);if(map){if(!sectionEnabled(req.siteSections,'jobs'))return send(req,res,404,'Not found','text/plain');const n=Number(map[1]);if(n>4000)return send(req,res,404,'Not found','text/plain');const data=await jobs.browse({offset:(n-1)*25});if((n-1)*25>=data.total)return send(req,res,404,'Not found','text/plain');let xml=sitemap(data.rows);for(const p of staticPaths)xml=xml.replace('<url><loc>'+ORIGIN+p+'</loc></url>','');return send(req,res,200,xml,'application/xml; charset=utf-8');}
   const base=pathname.replace(/^\//,'').replace(/\.html$/,'');if(privateRoutes.has(base))res.setHeader('X-Robots-Tag','noindex,nofollow');
   if(['ajm-business-page','ajm-business-page.html'].includes(pathname.slice(1))&&uuid.test(url.searchParams.get('listing')||'')&&!url.searchParams.has('preview')){
    const file=applyContact(fs.readFileSync(path.join(root,'ajm-business-page.html'),'utf8'),await getContact()),canonical='/ajm-business-page?listing='+url.searchParams.get('listing');return send(req,res,200,file.replace(/<meta name="robots" content="[^"]*">/,'<meta name="robots" content="index,follow,max-image-preview:large">').replace('</head>',`<link rel="canonical" href="${esc(ORIGIN+canonical)}"></head>`));
   }
   const rewrite=config.rewrites.find(rule=>rule.source===pathname)?.destination || pathname;
   if(/^\/[a-zA-Z0-9-]+\.html$/.test(rewrite)){
    const file=path.join(root,rewrite.slice(1));
    if(fs.existsSync(file)&&fs.statSync(file).isFile()){const html=fs.readFileSync(file,'utf8');return send(req,res,200,contactPages.has(path.basename(file))?applyContact(html,await getContact()):html);}
   }
   return await serveHandler(req,res,{...config,public:root,directoryListing:false});
  }catch(error){console.error('Public search page unavailable:',String(error.message).slice(0,180));return send(req,res,503,errorPage('Please try again shortly','This page could not be refreshed. Please return shortly.'),'text/html; charset=utf-8',{'Retry-After':'60','X-Robots-Tag':'noindex'});}
 });
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){const server=createSiteServer(),port=process.env.PORT===undefined?3000:Number(process.env.PORT);if(!Number.isInteger(port)||port<0||port>65535)throw new Error('Invalid PORT');server.listen(port,'0.0.0.0',()=>console.log('Accepting connections at http://0.0.0.0:'+server.address().port));for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>{server.close(()=>process.exit(0));setTimeout(()=>process.exit(1),10000).unref();});}
