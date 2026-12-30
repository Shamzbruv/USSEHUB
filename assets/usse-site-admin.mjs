import {createClient} from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.108.2/+esm';
import {SUPABASE_URL,SUPABASE_ANON_KEY} from './usse-public-config.mjs';
import {sectionEnabled} from './usse-site-core.mjs?v=20261126';
import {mountContactDetails} from './usse-contact-admin.mjs?v=20261230';
import {escapeHtml as e,csvCell} from './usse-leads-core.mjs';

const sb=createClient(SUPABASE_URL,SUPABASE_ANON_KEY);
const $=id=>document.getElementById(id);
const filters=$('analytics-filters');
let authorized=false,sections=[],report=null,chart=null,loading=false,requestVersion=0,authEpoch=0;
const number=value=>Number(value || 0).toLocaleString('en-JM');
const date=value=>new Date(value).toLocaleString('en-JM',{timeZone:'America/Jamaica',dateStyle:'medium',timeStyle:'short'});
function notice(message,error=false){$('analytics-notice').textContent=message;$('analytics-notice').dataset.error=String(error);}
async function rpc(name,payload){const {data,error}=await sb.rpc(name,payload);if(error)throw error;return data;}
function table(headers,rows){return `<table><thead><tr>${headers.map(name=>'<th scope="col">'+e(name)+'</th>').join('')}</tr></thead><tbody>${rows.length?rows.map(row=>'<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join(''):'<tr><td colspan="'+headers.length+'">No recorded activity for this period.</td></tr>'}</tbody></table>`;}
function preset(days){
    const today=new Date().toLocaleDateString('en-CA',{timeZone:'America/Jamaica'});
    const start=new Date(today+'T12:00:00Z');start.setUTCDate(start.getUTCDate()-Number(days)+1);
    filters.elements.from.value=start.toISOString().slice(0,10);filters.elements.to.value=today;
}
function currentPayload(){return {p_from:filters.elements.from.value,p_to:filters.elements.to.value,p_section:filters.elements.section.value || null};}
function actionLabel(key){return {contact:'Contact actions',share:'Share clicks',search:'Searches / filter submissions',apply:'Apply actions',outbound:'External link clicks'}[key] || key;}
function renderReport(){
    const k=report.kpis;
    $('analytics-period').textContent=report.from+' through '+report.to+' · Jamaica time · Updated '+date(report.generated_at);
    $('analytics-collection').textContent='Tracking enabled '+date(report.tracking_since)+'. '+(report.first_recorded_at?'First recorded traffic '+date(report.first_recorded_at)+'. ':'No traffic has been recorded yet. ')+number(k.section_views)+' section views · '+number(k.maintenance_views)+' views of paused pages · '+number(k.unidentified_views)+' page views without a browser identifier.';
    $('analytics-kpis').innerHTML=[['Page views',k.page_views],['Unique browsers',k.visitors],['Sessions',k.sessions],['Visitor actions',k.interactions]].map(([label,value])=>`<article><span>${e(label)}</span><strong>${number(value)}</strong></article>`).join('');
    $('analytics-sections').innerHTML=table(['Section','Page views','Section views','Browsers','Sessions','Actions'],report.sections.map(row=>[e(row.label),number(row.page_views),number(row.section_views),number(row.visitors),number(row.sessions),number(row.interactions)]));
    $('analytics-pages').innerHTML=table(['Page','Views','Browsers','Sessions'],report.pages.map(row=>[`<a href="${e(row.page_path)}" target="_blank" rel="noopener">${e(row.page_path)}</a>`,number(row.page_views),number(row.visitors),number(row.sessions)]));
    $('analytics-sources').innerHTML=table(['Source','Medium','Campaign','Views','Browsers'],report.sources.map(row=>[e(row.source),e(row.medium || '—'),e(row.campaign || '—'),number(row.page_views),number(row.visitors)]));
    $('analytics-devices').innerHTML=table(['Device','Views'],report.devices.map(row=>[e(row.device),number(row.page_views)]));
    $('analytics-actions').innerHTML=table(['Action','Count'],report.actions.map(row=>[e(actionLabel(row.event_type)),number(row.total)]));
    $('analytics-daily').innerHTML=table(['Jamaica date','Page views','Browsers','Sessions','Section views'],report.daily.map(row=>[e(row.day),number(row.page_views),number(row.visitors),number(row.sessions),number(row.section_views)]));
    if(chart)chart.destroy();
    if(window.Chart){
        const colour=getComputedStyle(document.documentElement).getPropertyValue('--hub-ink').trim();
        chart=new window.Chart($('analytics-chart'),{type:'line',data:{labels:report.daily.map(row=>row.day.slice(5)),datasets:[{label:'Page views',data:report.daily.map(row=>row.page_views),borderColor:'#12677b',tension:.2},{label:'Sessions',data:report.daily.map(row=>row.sessions),borderColor:'#9b6c18',tension:.2}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{labels:{color:colour}}},scales:{x:{ticks:{color:colour,maxTicksLimit:12}},y:{beginAtZero:true,ticks:{color:colour,precision:0}}}}});
    }else $('analytics-chart').hidden=true;
    $('analytics-export').disabled=false;
}
async function loadReport(){
    if(!authorized)return;
    const version=++requestVersion;loading=true;
    $('analytics-refresh').disabled=true;
    try{
        const next=await rpc('site_analytics',currentPayload());
        if(version!==requestVersion || !authorized)return;
        if(!next?.kpis || !Array.isArray(next.sections))throw new Error('The traffic report was incomplete. Refresh to try again.');
        report=next;renderReport();notice('Traffic report refreshed.');
    }catch(error){if(version===requestVersion)notice(error.message,true);}
    finally{if(version===requestVersion){loading=false;$('analytics-refresh').disabled=false;}}
}
function renderControls(){
    $('site-section-controls').innerHTML=sections.filter(section=>!section.parent).map(parent=>{
        const group=[parent,...sections.filter(section=>section.parent===parent.key)];
        return `<section class="site-control-group"><h3>${e(parent.label)}</h3>${group.map(section=>{
            const active=sectionEnabled(sections,section.key);
            return `<form class="site-section-form" data-section="${e(section.key)}"><div><label class="market-check"><input type="checkbox" name="enabled"${section.enabled?' checked':''}>${e(section.label)}</label><small class="site-control-state">${active?'Available':section.enabled?'Paused by parent section':'Paused'}</small></div>${!section.parent?`<label>Visitor update message<input type="text" name="message" value="${e(section.message)}" minlength="5" maxlength="240" required></label>`:'<span></span>'}<button type="submit">Save section</button></form>`;
        }).join('')}</section>`;
    }).join('');
}
const contactDetails=mountContactDetails({form:$('site-contact-form'),rpc,notice,isAuthorized:()=>authorized});
async function loadControls(){
    if(!authorized)return;const epoch=authEpoch;
    const data=await rpc('manage_site_sections',{p_action:'list'});
    if(!authorized || epoch!==authEpoch)return;
    sections=data.sections;renderControls();
    const selected=filters.elements.section.value;
    filters.elements.section.innerHTML='<option value="">All sections</option>'+sections.map(section=>`<option value="${e(section.key)}">${e(section.label)}</option>`).join('');
    filters.elements.section.value=selected;
}
$('site-section-controls').onsubmit=async event=>{
    event.preventDefault();if(!authorized)return;
    const form=event.target.closest('[data-section]');if(!form)return;
    const epoch=authEpoch;
    const section=sections.find(item=>item.key===form.dataset.section);
    const button=form.querySelector('button');if(button.disabled)return;
    const payload={key:section.key,enabled:form.elements.enabled.checked,message:form.elements.message?.value || section.message,revision:section.revision};
    button.disabled=true;
    try{
        const data=await rpc('manage_site_sections',{p_action:'update',p_payload:payload});
        if(!authorized || epoch!==authEpoch)return;
        sections=data.sections;renderControls();notice(section.label+' settings saved. New page loads update within five seconds.');
    }catch(error){if(epoch===authEpoch){notice(error.message,true);button.disabled=false;}}
};
$('sections-refresh').onclick=()=>loadControls().then(()=>notice('Section settings refreshed.')).catch(error=>notice(error.message,true));
function showTab(name){
    $('analytics-traffic').hidden=name!=='traffic';$('analytics-section-controls').hidden=name!=='sections';$('analytics-contact-details').hidden=name!=='contact';
    document.querySelectorAll('[data-site-tab]').forEach(item=>item.setAttribute('aria-pressed',String(item.dataset.siteTab===name)));
    if(name==='traffic')chart?.resize();
}
document.querySelectorAll('[data-site-tab]').forEach(button=>button.onclick=()=>showTab(button.dataset.siteTab));
const openLinkedTab=()=>{if(location.hash==='#contact-details')showTab('contact');};
window.addEventListener('hashchange',openLinkedTab);openLinkedTab();
filters.onsubmit=event=>{event.preventDefault();loadReport();};
filters.elements.preset.onchange=()=>{if(filters.elements.preset.value!=='custom'){preset(filters.elements.preset.value);loadReport();}};
filters.elements.from.onchange=filters.elements.to.onchange=()=>{filters.elements.preset.value='custom';};
$('analytics-refresh').onclick=loadReport;
$('analytics-exclude').onchange=()=>{try{localStorage.setItem('usse-analytics-exclude',String($('analytics-exclude').checked));notice('Browser tracking preference saved. Reload any open public pages to apply it.');}catch{notice('This browser could not save the tracking preference.',true);}};
$('analytics-export').onclick=()=>{
    if(!report)return;
    const groups=[['Summary',['From','Through','Page views','Unique browsers','Sessions','Visitor actions'],[[report.from,report.to,report.kpis.page_views,report.kpis.visitors,report.kpis.sessions,report.kpis.interactions]]],['Sections',['Section','Page views','Section views','Browsers','Sessions','Actions'],report.sections.map(r=>[r.label,r.page_views,r.section_views,r.visitors,r.sessions,r.interactions])],['Daily traffic',['Date','Page views','Browsers','Sessions','Section views'],report.daily.map(r=>[r.day,r.page_views,r.visitors,r.sessions,r.section_views])],['Pages',['Page','Views','Browsers','Sessions'],report.pages.map(r=>[r.page_path,r.page_views,r.visitors,r.sessions])],['Sources',['Source','Medium','Campaign','Views','Browsers'],report.sources.map(r=>[r.source,r.medium,r.campaign,r.page_views,r.visitors])],['Actions',['Action','Count'],report.actions.map(r=>[actionLabel(r.event_type),r.total])]];
    const csv=groups.map(([title,headers,rows])=>[[title],headers,...rows].map(row=>row.map(csvCell).join(',')).join('\r\n')).join('\r\n\r\n');
    const url=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}));const anchor=document.createElement('a');anchor.href=url;anchor.download='ajm-traffic-'+report.from+'-'+report.to+'.csv';anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
async function init(){
    const epoch=++authEpoch;authorized=false;$('analytics-workspace').hidden=true;
    try{
        const {data:{user},error}=await sb.auth.getUser();
        if(epoch!==authEpoch)return;
        if(error || !user){$('analytics-login').hidden=false;notice('Sign in to view analytics and manage public sections.');return;}
        const {data:profile,error:profileError}=await sb.from('profiles').select('role,account_status').eq('id',user.id).maybeSingle();
        if(epoch!==authEpoch)return;
        if(profileError || profile?.role!=='admin' || profile.account_status!=='active' || !user.email_confirmed_at)throw new Error('An active, verified administrator account is required.');
        authorized=true;$('analytics-signout').hidden=false;$('analytics-login').hidden=true;$('analytics-workspace').hidden=false;
        try{if(localStorage.getItem('usse-analytics-exclude')===null)localStorage.setItem('usse-analytics-exclude','true');$('analytics-exclude').checked=localStorage.getItem('usse-analytics-exclude')==='true';}catch{}
        await loadControls();await loadReport();
        // Loaded last and on its own, so a problem here cannot block the other tabs.
        try{await contactDetails.load();}catch(error){if(epoch===authEpoch)notice('Contact details could not be loaded: '+error.message,true);}
    }catch(error){if(epoch===authEpoch){$('analytics-login').hidden=false;notice(error.message,true);}}
}
$('analytics-signout').onclick=async()=>{const {error}=await sb.auth.signOut();if(error)notice(error.message,true);};
$('analytics-login-form').onsubmit=async event=>{
    event.preventDefault();const form=event.currentTarget;const button=form.querySelector('button');button.disabled=true;
    try{const {error}=await sb.auth.signInWithPassword({email:form.elements.email.value.trim(),password:form.elements.password.value});if(error)throw error;form.elements.password.value='';await init();}catch(error){notice(error.message,true);}finally{button.disabled=false;}
};
sb.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT'){authEpoch++;authorized=false;requestVersion++;report=null;sections=[];$('analytics-signout').hidden=true;chart?.destroy();chart=null;$('analytics-workspace').hidden=true;$('analytics-login').hidden=false;$('analytics-kpis').replaceChildren();$('site-section-controls').replaceChildren();contactDetails.clear();notice('Signed out.');}});
preset(30);await init();
setInterval(()=>{if(authorized && !loading && document.visibilityState==='visible' && !$('analytics-traffic').hidden)loadReport();},60000);
