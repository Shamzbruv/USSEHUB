import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';import {escapeHtml} from '../assets/usse-leads-core.mjs';
const source=fs.readFileSync('assets/usse-ad-preparation.mjs','utf8').replace(/^import .*\n/gm,'');
const user={id:'11111111-1111-4111-8111-111111111111',email_confirmed_at:'2026-12-10'};
const pkg={id:'22222222-2222-4222-8222-222222222222',name:'Banner Ad',product_type:'display_ad',is_orderable:true};
function fixture({failList=false,failCatalogue=false,failAccounts=false,profileRole='admin',noUser=false}={}){
 const nodes=new Map(),fields=Object.fromEntries(['image','package_id','headline','body_text','cta_url'].map(id=>[id,{value:'',disabled:false}]));
 function node(id){if(!nodes.has(id))nodes.set(id,{hidden:true,disabled:false,dataset:{},textContent:'',innerHTML:'',value:'',replaceChildren(){this.innerHTML='';},removeAttribute(){},setAttribute(){},querySelectorAll(){return [];},addEventListener(){}});return nodes.get(id);}
 const form=node('ad-prep-form');form.elements=fields;form.querySelectorAll=()=>Object.values(fields);form.reset=()=>{for(const field of Object.values(fields))field.value='';};fields.package_id.replaceChildren=()=>{fields.package_id.innerHTML='';};
 let authCallback;const calls=[],deferred={};const state={failList,failCatalogue,failAccounts,profileRole,noUser};
 const backend=async(name,payload)=>{
  calls.push([name,payload]);if(deferred[name])return deferred[name](payload);
  if(name==='get_ad_catalog')return state.failCatalogue?{error:{code:'XX000',message:'Catalogue service unavailable'}}:{data:{access:{can_view_details:true},packages:[pkg]}};
  if(name==='manage_advertising_access')return state.failAccounts?{error:{code:'XX000',message:'Access service unavailable'}}:{data:{accounts:[{user_id:'member',name:'Test business',email:'test@example.test',role:'member',access:{state:'pending',revision:1}}]}};
  if(name==='manage_single_image_ad' && payload.p_action==='reserve')return {data:{id:'new-draft',order_id:'new-order',object_path:'private/qa.png',state:'draft'}};
  if(name==='manage_single_image_ad' && payload.p_action==='submit')return {data:{id:'new-draft',order_id:'new-order',object_path:'private/qa.png',state:'submitted'}};
  if(name==='manage_single_image_ad')return state.failList?{error:{code:'42702',message:'column reference "d.order_id" is ambiguous'}}:{data:{preparations:[{id:'draft',state:'submitted',order_id:'order',order:{order_number:'QA-1',creative_snapshot:{headline:'<script>unsafe</script>'}}}]}};
  throw Error(name);
 };
 const sb={auth:{getUser:async()=>({data:{user:state.noUser?null:user}}),onAuthStateChange:cb=>{authCallback=cb;},signOut:async()=>({})},from:()=>({select:()=>({eq:()=>({maybeSingle:async()=>({data:{role:state.profileRole,account_status:'active'}})})})}),rpc:backend,storage:{from:()=>({upload:async()=>({error:null})})}};
 const scope={createClient:()=>sb,SUPABASE_URL:'',SUPABASE_ANON_KEY:'',e:escapeHtml,validateAdImage:async()=>({mime:'image/png',file_size:40}),adImageCopy:value=>value,AD_IMAGE_BUCKET:'ad-image-preparations',crypto,URL,location:{href:'https://ussehub.com/ajm-ad-preparation'},document:{getElementById:node,querySelectorAll:()=>[]},console,setTimeout};vm.createContext(scope);
 const ready=vm.runInContext('(async()=>{'+source+';return {loadWorkspace,loadPreparations,loadAccounts,resetDraft,init,chooseImage,form,setBusy:value=>{busy=value;},setReservation:value=>{reservation=value;},getState:()=>({authorized,epoch,reservation,busy})};})()',scope);
 return {ready,node,fields,state,calls,deferred,auth:event=>authCallback(event)};
}
const broken=fixture({failList:true}),app=await broken.ready;
assert.equal(broken.node('ad-prep-login').hidden,true,'a SQL failure must not show the sign-in form');assert.equal(broken.node('ad-prep-workspace').hidden,false);assert.equal(broken.node('ad-prep-signout').hidden,false);assert.equal(broken.node('ad-prep-submit').disabled,false,'working preparation controls remain usable');assert.match(broken.node('ad-access-list').innerHTML,/Test business/);assert.match(broken.node('ad-prep-list-status').textContent,/could not be loaded/);assert(!broken.node('ad-prep-notice').textContent.includes('d.order_id'));assert.match(broken.node('ad-prep-notice').textContent,/session is still active/);assert.equal(broken.node('ad-prep-retry').hidden,false);
broken.state.failList=false;await broken.node('ad-prep-retry').onclick();assert.match(broken.node('ad-prep-list').innerHTML,/QA-1/);assert(!broken.node('ad-prep-list').innerHTML.includes('<script>'));assert.equal(broken.node('ad-prep-list-status').textContent,'');assert.equal(broken.node('ad-prep-retry').hidden,true);assert.equal(broken.node('ad-prep-login').hidden,true);
const catalogueFailure=fixture({failCatalogue:true});await catalogueFailure.ready;assert.equal(catalogueFailure.node('ad-prep-login').hidden,true);assert.equal(catalogueFailure.node('ad-prep-workspace').hidden,false);assert.match(catalogueFailure.node('ad-prep-list').innerHTML,/QA-1/);assert.equal(catalogueFailure.node('ad-prep-submit').disabled,true);assert.equal(catalogueFailure.fields.package_id.disabled,true);
catalogueFailure.state.failCatalogue=false;await catalogueFailure.node('ad-prep-retry').onclick();assert.equal(catalogueFailure.node('ad-prep-submit').disabled,false);assert.equal(catalogueFailure.fields.package_id.disabled,false);
const accessFailure=fixture({failAccounts:true});await accessFailure.ready;assert.equal(accessFailure.node('ad-prep-login').hidden,true);assert.match(accessFailure.node('ad-prep-list').innerHTML,/QA-1/);assert.match(accessFailure.node('ad-access-list-status').textContent,/could not be loaded/);
const signedOut=fixture({noUser:true});await signedOut.ready;assert.equal(signedOut.node('ad-prep-login').hidden,false);assert.equal(signedOut.node('ad-prep-workspace').hidden,true);assert.equal(signedOut.calls.length,0);
const member=fixture({profileRole:'member'});await member.ready;assert.equal(member.node('ad-prep-workspace').hidden,true);assert.equal(member.calls.length,0);
// A response arriving after sign-out must not repopulate private data or reset a newer operation.
let finish;broken.deferred.manage_single_image_ad=()=>new Promise(resolve=>{finish=resolve;});const loading=broken.node('ad-prep-refresh').onclick();broken.auth('SIGNED_OUT');finish({data:{preparations:[{id:'old',order:{order_number:'PRIVATE'}}]}});await loading;assert.equal(broken.node('ad-prep-list').innerHTML,'');assert.equal(broken.node('ad-prep-workspace').hidden,true);assert.equal(broken.node('ad-prep-notice').textContent,'Signed out.');
// Returning to the workspace resets controls locked by a previously completed/failed draft.
delete broken.deferred.manage_single_image_ad;app.setBusy(true);app.setReservation({order_id:'old-order'});for(const field of Object.values(broken.fields))field.disabled=true;await app.init();assert.equal(app.getState().busy,false);assert.equal(app.getState().reservation,null);assert.equal(broken.fields.headline.disabled,false);assert.equal(broken.node('ad-prep-submit').disabled,false);
// A successful submission followed by a list failure stays submitted; refresh
// retries only the list, rather than creating another order or upload.
const submitted=fixture(),submittedApp=await submitted.ready;
await submittedApp.chooseImage([new Blob(['qa image'])]);
Object.assign(submitted.fields.headline,{value:'QA headline'});Object.assign(submitted.fields.body_text,{value:'QA body text'});Object.assign(submitted.fields.cta_url,{value:'https://example.test/'});submitted.fields.package_id.value=pkg.id;
submitted.state.failList=true;await submittedApp.form.onsubmit({preventDefault(){}});
assert.equal(submitted.node('ad-prep-login').hidden,true);assert.equal(submitted.node('ad-prep-submit').disabled,true);assert.equal(submittedApp.getState().reservation.state,'submitted');
const submittedCalls=submitted.calls.filter(([name,payload])=>name==='manage_single_image_ad' && payload.p_action!=='list').length;
submitted.state.failList=false;await submitted.node('ad-prep-retry').onclick();assert.equal(submitted.calls.filter(([name,payload])=>name==='manage_single_image_ad' && payload.p_action!=='list').length,submittedCalls);assert.equal(submitted.node('ad-prep-submit').disabled,true);
// A reservation that finishes after sign-out cannot restore an old draft.
submittedApp.resetDraft();await submittedApp.chooseImage([new Blob(['another image'])]);submitted.fields.headline.value='Another QA headline';submitted.fields.body_text.value='Another QA body';submitted.fields.cta_url.value='https://example.test/';submitted.fields.package_id.value=pkg.id;
let releaseReservation;submitted.deferred.manage_single_image_ad=()=>new Promise(resolve=>{releaseReservation=resolve;});
const pendingSubmit=submittedApp.form.onsubmit({preventDefault(){}});submitted.auth('SIGNED_OUT');releaseReservation({data:{id:'old-draft',order_id:'old-order',object_path:'old.png'}});await pendingSubmit;assert.equal(submittedApp.getState().reservation,null);assert.equal(submittedApp.getState().busy,false);assert.equal(submitted.node('ad-prep-list').innerHTML,'');
console.log('Preparation UI recovery passed: independent resource loads, SQL failure without false sign-in, retries, safe rendering, catalogue availability, unauthorized states, sign-out races and unlocked re-entry.');
