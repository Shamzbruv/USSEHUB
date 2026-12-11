import {createClient} from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.108.2/+esm';
import {SUPABASE_URL,SUPABASE_ANON_KEY} from './usse-public-config.mjs';
import {escapeHtml as e} from './usse-leads-core.mjs';
import {validateAdImage,adImageCopy,AD_IMAGE_BUCKET} from './usse-ad-image-core.mjs?v=20261211';
const sb=createClient(SUPABASE_URL,SUPABASE_ANON_KEY),$=id=>document.getElementById(id),form=$('ad-prep-form');
let authorized=false,epoch=0,file=null,fileInfo=null,previewUrl=null,reservation=null,requestId=crypto.randomUUID(),accounts=[],preparations=[],busy=false,selectionVersion=0;
function notice(message,error=false){$('ad-prep-notice').textContent=message;$('ad-prep-notice').dataset.error=String(error);}
async function rpc(name,payload){const {data,error}=await sb.rpc(name,payload);if(error)throw error;return data;}
function preview(copy={}){$('ad-preview-headline').textContent=copy.headline || 'Your business headline';$('ad-preview-body').textContent=copy.body_text || 'A short introduction to your offer.';try{$('ad-preview-domain').textContent=new URL(copy.cta_url).hostname;}catch{$('ad-preview-domain').textContent='Your destination website';}}
form.addEventListener('input',()=>preview({headline:form.elements.headline.value,body_text:form.elements.body_text.value,cta_url:form.elements.cta_url.value}));
function lock(locked){for(const field of form.querySelectorAll('input,textarea,select'))field.disabled=locked;}
function clearImage(){selectionVersion++;file=null;fileInfo=null;form.elements.image.value='';if(previewUrl)URL.revokeObjectURL(previewUrl);previewUrl=null;$('ad-prep-preview').removeAttribute('src');$('ad-prep-preview').hidden=true;$('ad-prep-placeholder').hidden=false;}
async function chooseImage(files){
    if(reservation || busy)return;
    clearImage();const version=selectionVersion,current=epoch;
    try{if(files.length!==1)throw new Error('Choose exactly one image.');const candidate=files[0];const info=await validateAdImage(candidate);if(version!==selectionVersion || current!==epoch)return;file=candidate;fileInfo=info;previewUrl=URL.createObjectURL(file);$('ad-prep-preview').src=previewUrl;$('ad-prep-preview').hidden=false;$('ad-prep-placeholder').hidden=true;notice('Image checked. Complete the copy and submit for private review.');}
    catch(error){if(version===selectionVersion)notice(error.message,true);}
}
form.elements.image.onchange=event=>chooseImage([...event.target.files]);
$('ad-image-drop').addEventListener('dragover',event=>event.preventDefault());
$('ad-image-drop').addEventListener('drop',event=>{event.preventDefault();chooseImage([...event.dataTransfer.files]);});
function resetDraft(){if(busy)return;reservation=null;requestId=crypto.randomUUID();lock(false);clearImage();form.reset();$('ad-prep-submit').disabled=false;preview();}
$('ad-prep-new').onclick=()=>{resetDraft();notice('A new private draft is ready. Earlier preparations remain in the review list.');};
form.onsubmit=async event=>{
    event.preventDefault();if(!authorized || busy)return;const current=epoch;
    try{
        if(!file || !fileInfo)throw new Error('Choose and validate one image first.');
        const copy=adImageCopy({headline:form.elements.headline.value,body_text:form.elements.body_text.value,cta_url:form.elements.cta_url.value});
        busy=true;$('ad-prep-submit').disabled=true;lock(true);
        reservation=await rpc('manage_single_image_ad',{p_action:'reserve',p_payload:{id:requestId,package_id:form.elements.package_id.value,...fileInfo}});
        if(current!==epoch)return;
        const {error}=await sb.storage.from(AD_IMAGE_BUCKET).upload(reservation.object_path,file,{upsert:false,contentType:fileInfo.mime,cacheControl:'0'});
        if(error && !/already exists|duplicate/i.test(error.message) && String(error.statusCode)!=='409')throw error;
        if(current!==epoch)return;
        const result=await rpc('manage_single_image_ad',{p_action:'submit',p_payload:{id:requestId,...copy}});
        if(current!==epoch)return;
        notice('Submitted for private review. The order is '+result.order_id+'. Publication remains disabled pending placement and eligibility decisions.');
        await loadPreparations();
    }catch(error){if(current===epoch){notice(error.message+' You can retry this same draft.',true);$('ad-prep-submit').disabled=false;if(!reservation)lock(false);}}
    finally{busy=false;}
};
async function showPreparation(id){
    const current=epoch,row=preparations.find(item=>item.id===id);if(!row || !authorized)return;
    const {data,error}=await sb.storage.from(AD_IMAGE_BUCKET).createSignedUrl(row.object_path,300);
    if(current!==epoch)return;if(error){notice(error.message,true);return;}
    $('ad-prep-preview').src=data.signedUrl;$('ad-prep-preview').hidden=false;$('ad-prep-placeholder').hidden=true;preview(row.order?.creative_snapshot);notice('Viewing a private preparation. Public delivery is disabled.');
}
async function loadPreparations(){
    if(!authorized)return;const current=epoch;const data=await rpc('manage_single_image_ad',{p_action:'list'});if(current!==epoch)return;
    preparations=data.preparations || [];
    $('ad-prep-list').innerHTML=preparations.length?'<table><thead><tr><th>Order</th><th>Headline</th><th>Review state</th><th>Preview</th></tr></thead><tbody>'+preparations.map(row=>'<tr><td>'+e(row.order?.order_number || row.order_id)+'</td><td>'+e(row.order?.creative_snapshot?.headline || 'Image preparation')+'</td><td>'+e(row.state)+' · publication disabled</td><td><button type="button" data-prepared-image="'+e(row.id)+'">View private image</button></td></tr>').join('')+'</tbody></table>':'<p>No image preparations yet.</p>';
    $('ad-prep-list').querySelectorAll('[data-prepared-image]').forEach(button=>button.onclick=()=>showPreparation(button.dataset.preparedImage));
    const selected=new URL(location.href).searchParams.get('order');const row=preparations.find(item=>item.order_id===selected);if(row)await showPreparation(row.id);
}
function renderAccounts(){
    $('ad-access-list').innerHTML='<table><thead><tr><th>Account</th><th>Current access</th><th>Enquiry / review</th><th>Review access</th></tr></thead><tbody>'+accounts.map(row=>'<tr><td>'+e(row.name || row.email)+'<small class="ad-access-note">'+e(row.email)+'</small></td><td>'+e(row.access.state)+'<small class="ad-access-note">'+e((row.access.reason || '').replaceAll('_',' '))+'</small></td><td>'+e(row.request_note || 'No request submitted')+'<small class="ad-access-note">'+e(row.review_note || '')+'</small></td><td>'+(row.role==='admin'?'Administrator access':`<form class="ad-access-form" data-access-user="${e(row.user_id)}"><label>Decision<select name="status"><option value="approved">Approve advertising access</option><option value="revoked">Revoke advertising access</option></select></label><label>Review note<input name="note" required minlength="5" maxlength="1000"></label><button type="submit">Save review</button></form>`)+'</td></tr>').join('')+'</tbody></table>';
}
async function loadAccounts(){if(!authorized)return;const current=epoch;const data=await rpc('manage_advertising_access',{p_action:'list'});if(current!==epoch)return;accounts=data.accounts || [];renderAccounts();}
$('ad-access-list').onsubmit=async event=>{
    event.preventDefault();if(!authorized)return;const current=epoch,review=event.target.closest('[data-access-user]');if(!review)return;const account=accounts.find(row=>row.user_id===review.dataset.accessUser),button=review.querySelector('button');if(!account || button.disabled)return;button.disabled=true;
    try{const data=await rpc('manage_advertising_access',{p_action:'review',p_payload:{user_id:account.user_id,status:review.elements.status.value,note:review.elements.note.value.trim(),revision:account.access.revision}});if(current!==epoch)return;accounts=data.accounts;renderAccounts();notice('Advertising access reviewed. Other account roles and benefits were not changed.');}
    catch(error){if(current===epoch){notice(error.message,true);button.disabled=false;}}
};
$('ad-prep-refresh').onclick=()=>loadPreparations().catch(error=>notice(error.message,true));$('ad-access-refresh').onclick=()=>loadAccounts().catch(error=>notice(error.message,true));
document.querySelectorAll('[data-prep-tab]').forEach(button=>button.onclick=()=>{const image=button.dataset.prepTab==='image';$('ad-prep-image').hidden=!image;$('ad-prep-access').hidden=image;document.querySelectorAll('[data-prep-tab]').forEach(item=>item.setAttribute('aria-pressed',String(item===button)));});
function clearSession(){epoch++;authorized=false;accounts=[];preparations=[];reservation=null;$('ad-prep-workspace').hidden=true;$('ad-prep-signout').hidden=true;$('ad-prep-list').replaceChildren();$('ad-access-list').replaceChildren();form.elements.package_id.replaceChildren();clearImage();form.reset();preview();}
async function init(){
    clearSession();const current=epoch;
    try{const {data:{user},error}=await sb.auth.getUser();if(current!==epoch)return;if(error || !user){$('ad-prep-login').hidden=false;notice('Sign in with a verified administrator account.');return;}
        const {data:profile,error:profileError}=await sb.from('profiles').select('role,account_status').eq('id',user.id).maybeSingle();if(current!==epoch)return;
        if(profileError || profile?.role!=='admin' || profile.account_status!=='active' || !user.email_confirmed_at)throw new Error('Only active, verified administrators can prepare these ads or review access.');
        authorized=true;$('ad-prep-login').hidden=true;$('ad-prep-workspace').hidden=false;$('ad-prep-signout').hidden=false;
        const catalog=await rpc('get_ad_catalog',{});if(current!==epoch)return;
        form.elements.package_id.innerHTML=(catalog.packages || []).filter(pkg=>pkg.product_type==='display_ad' && pkg.is_orderable).map(pkg=>'<option value="'+e(pkg.id)+'">'+e(pkg.name)+'</option>').join('');
        await Promise.all([loadAccounts(),loadPreparations()]);if(current===epoch)notice('Private preparation and advertising access are ready.');
    }catch(error){if(current===epoch){$('ad-prep-login').hidden=false;notice(error.message,true);}}
}
$('ad-prep-login-form').onsubmit=async event=>{event.preventDefault();const login=event.currentTarget,button=login.querySelector('button');button.disabled=true;try{const {error}=await sb.auth.signInWithPassword({email:login.elements.email.value.trim(),password:login.elements.password.value});if(error)throw error;login.elements.password.value='';await init();}catch(error){notice(error.message,true);}finally{button.disabled=false;}};
$('ad-prep-signout').onclick=async()=>{const {error}=await sb.auth.signOut();if(error)notice(error.message,true);};
sb.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT'){clearSession();$('ad-prep-login').hidden=false;notice('Signed out.');}});
await init();
