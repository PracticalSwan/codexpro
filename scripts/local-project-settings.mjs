// Operator-only project settings. Never mount this listener on the tunneled MCP app.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readWorkspaceProfile, saveWorkspaceProfile, codexProHome } from '../dist/profileStore.js';
import { resolveBashRuntime } from '../dist/bashOps.js';
import { readSettingsJson, updateSettingsJson, SettingsConflictError } from './settings-storage.mjs';

const profiles = ['safe', 'full', 'unrestricted'];
const LIMIT = 32;
const BODY_LIMIT = 32768;
const samePath = (a,b) => path.relative(a,b) === '';
const inside = (root, target) => { const rel = path.relative(root,target); return !rel || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+path.sep)); };
const revision = profile => createHash('sha256').update(JSON.stringify(profile)).digest('hex');
const fail = (message, status=400) => { const error = new Error(message); error.status=status; throw error; };
function canonical(input) {
  if (typeof input !== 'string' || !path.isAbsolute(input) || input.length > 4096 || Array.from(input).some(c=>c.charCodeAt(0)<32 || c.charCodeAt(0)===127)) fail('Enter an absolute directory path.');
  try {
    const real = fs.realpathSync.native(input);
    if (!fs.statSync(real).isDirectory()) fail('Not a directory.');
    return real;
  } catch { fail('Directory is unavailable or is not a folder: '+input); }
}
function directoryIdentity(target) {
  const real=canonical(target);
  if(!samePath(real,target))fail('Directory canonical identity changed: '+target,409);
  const info=fs.statSync(real,{bigint:true});
  if(info.ino===0n)fail('Directory identity is unavailable: '+target);
  return [String(info.dev),String(info.ino),String(info.birthtimeNs)].join(':');
}
function protectedDirectory(target, profile) {
  const home = os.homedir();
  const candidates = [codexProHome(), profile.codexDir, process.env.CODEXPRO_CODEX_DIR,
    ...['CODEXPRO_OPERATION_DIR','CODEXPRO_CHECKPOINT_DIR','CODEXPRO_ACTIVITY_DIR','CODEXPRO_TRUST_DIR','CODEXPRO_GOAL_DIR','CODEXPRO_JOB_DIR','CODEXPRO_BATCH_DIR'].map(k=>process.env[k]),
    ...['.codex','.codexpro','.ssh','.aws','.gnupg','.kube'].map(n=>path.join(home,n))].filter(Boolean);
  return candidates.some(p=>{
    const expanded = p.startsWith('~/') || p.startsWith('~'+path.sep) ? path.join(home,p.slice(2)) : path.resolve(p);
    let real = expanded; try { real=fs.realpathSync.native(expanded); } catch {}
    return inside(expanded,target) || inside(real,target);
  }) || target.split(path.sep).some(n=>['.git','.ssh','.codexpro','.codex','.codegraph','.aws','.gnupg','.kube'].includes(n.toLowerCase()));
}
function directories(values, root, profile, hostScope=false) {
  if (!Array.isArray(values) || values.length>LIMIT) fail('Select at most 32 directories.');
  const result = [];
  for (const value of values) {
    const real = canonical(value);
    if (samePath(real,root)) fail('The primary workspace is already included.');
    if (protectedDirectory(real,profile)) fail('Protected directory cannot be selected: '+real);
    if (!hostScope && (samePath(real,path.parse(real).root) || samePath(real,os.homedir()))) fail('Select an exact project directory, not a drive or home directory.');
    if (result.some(p=>samePath(p,real))) fail('Duplicate directory: '+real);
    result.push(real);
  }
  return result;
}
function runtimeSelection(profile) {
  return {bashRuntime:profile.bashRuntime??'auto',bashExecutable:profile.bashExecutable??'',gitExecutable:profile.gitExecutable??''};
}
function executablePath(input) {
  if(input==='')return '';
  if(typeof input!=='string'||!path.isAbsolute(input)||input.length>4096||Array.from(input).some(c=>c.charCodeAt(0)<32||c.charCodeAt(0)===127))fail('Enter an absolute executable path or leave it blank.');
  let real;
  try{real=fs.realpathSync.native(input);if(!fs.statSync(real).isFile())throw Error('Not a file');}catch{fail('Executable file is unavailable: '+input);}
  return real;
}
function validateRuntime(input,current) {
  const previous=runtimeSelection(current);
  if(input===undefined)return previous;
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!Object.hasOwn(previous,k)))fail('Invalid shell runtime settings.');
  const next={...previous,...input};
  if(!['auto','native-bash','wsl'].includes(next.bashRuntime)||(next.bashRuntime==='wsl'&&process.platform!=='win32'))fail('Choose a supported Bash runtime.');
  if(JSON.stringify(next)===JSON.stringify(previous))return previous;
  next.bashExecutable=executablePath(next.bashExecutable);
  next.gitExecutable=executablePath(next.gitExecutable);
  if(next.bashExecutable||next.bashRuntime==='wsl'){
    const runtime=resolveBashRuntime(next);
    if(!runtime.available)fail(runtime.error||'Bash runtime is unavailable.');
  }
  return next;
}
function executableIdentity(file) {
  const real=executablePath(file);
  if(!samePath(real,file))fail('Executable path changed: '+file,409);
  const stat=fs.statSync(real,{bigint:true});
  if(stat.ino===0n)fail('Executable identity is unavailable: '+file);
  return [stat.dev,stat.ino,stat.birthtimeNs,stat.size,stat.mtimeNs].map(String).join(':');
}
function reviewIdentities(selection,profile) {
  const previous=runtimeSelection(profile);
  const paths=[...selection.projects,...selection.hosts].map(directoryIdentity);
  if(JSON.stringify(selection.runtime)!==JSON.stringify(previous)){
    for(const file of [selection.runtime.bashExecutable,selection.runtime.gitExecutable])if(file)paths.push(executableIdentity(file));
  }
  return paths;
}
function globalPreferences() {
  const file=path.join(codexProHome(),'user-preferences.json');
  const raw=readSettingsJson(file)??{};
  return {file,raw,revision:revision(raw),selection:{autoUpdateEnabled:raw.autoUpdateEnabled===undefined||raw.autoUpdateEnabled===true,localServiceProbeEnabled:raw.localServiceProbeEnabled===true}};
}
function readBody(req) {
  return new Promise((resolve,reject)=>{
    let size=0; const chunks=[];
    req.on('data',chunk=>{ size+=chunk.length; if(size<=BODY_LIMIT)chunks.push(chunk); });
    req.on('end',()=>{ try { if(size>BODY_LIMIT)fail('Request is too large.',413); let text;try{text=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks))}catch{fail('Invalid UTF-8 request body.')};resolve(JSON.parse(text)); } catch(error){reject(error);} });
    req.on('error',reject);
  });
}
const page = String.raw`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CodexPro · Local settings</title><style nonce="NONCE">
:root{color-scheme:light dark;--bg:#f5f6f8;--card:#fff;--ink:#172230;--muted:#536477;--line:#d5dce5;--accent:#245dcc;--button:#fff;--hover:#eef3ff}
@media(prefers-color-scheme:dark){:root{--bg:#11161e;--card:#1c2531;--ink:#eef3fa;--muted:#acbacb;--line:#374353;--accent:#83adff;--button:#111b2d;--hover:#263850}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 system-ui,sans-serif}main{max-width:920px;margin:auto;padding:24px 16px 40px}header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:18px}h1{font-size:22px;margin:0;letter-spacing:-.5px}h2{font-size:16px;margin:0 0 5px}p{margin:4px 0 12px;color:var(--muted)}.tag{font-size:12px;border:1px solid var(--line);border-radius:20px;padding:5px 10px;color:var(--muted)}section{border:1px solid var(--line);border-radius:12px;background:var(--card);padding:16px;margin-bottom:12px;min-width:0}label{display:block;font-weight:600;margin-bottom:6px}input,select,button{font:inherit;border:1px solid var(--line);border-radius:7px;min-height:40px;padding:8px 12px;background:var(--card);color:var(--ink)}input,select{width:100%;min-width:0}button{cursor:pointer;white-space:normal;font-weight:600}button:hover{background:var(--hover)}button:disabled{opacity:.5;cursor:not-allowed}.primary{background:var(--accent);color:var(--button);border-color:var(--accent)}.primary:hover{filter:brightness(.93);background:var(--accent)}:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.row{display:flex;gap:8px;align-items:center;margin:8px 0;min-width:0}.row input{flex:1}.check{display:flex;align-items:center;gap:8px}.check input{width:16px;min-height:16px;flex-shrink:0}#bash-runtime,#bash-executable,#git-executable{margin-bottom:10px}.paths{list-style:none;padding:0;margin:10px 0}.paths li{display:flex;align-items:center;gap:12px;justify-content:space-between;border-top:1px solid var(--line);padding:8px 0}.paths code,code{overflow-wrap:anywhere;min-width:0;font-size:12px}.paths button{flex-shrink:0;min-height:34px;padding:5px 10px}.empty{color:var(--muted);font-size:13px}.actions{display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap}.error{color:var(--ink);border-left:3px solid #c34f36;padding-left:8px}dialog{max-width:min(720px,calc(100% - 24px));width:100%;color:var(--ink);background:var(--card);border:1px solid var(--line);border-radius:12px;padding:18px}dialog::backdrop{background:#0008}.browse-list{max-height:40vh;overflow:auto;display:grid;gap:5px;margin:10px 0}.browse-list button{text-align:left;overflow-wrap:anywhere}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:var(--bg);padding:12px;border-radius:8px;max-height:45vh;overflow:auto;font-size:12px}[hidden]{display:none!important}@media(max-width:480px){main{padding:15px 12px}.row{flex-wrap:wrap}.row input{flex:1 1 100%}.row button{flex:1}header{align-items:flex-start}.tag{white-space:nowrap}.actions button{flex:1}}
 .locations{display:flex;gap:6px;flex-wrap:wrap;margin:12px 0}.locations button{max-width:100%;overflow-wrap:anywhere;text-align:left;min-height:34px;padding:5px 9px}#running-profile{font-weight:600}#running-projects{margin-bottom:12px}dialog{max-height:calc(100dvh - 24px);overflow:auto}
</style></head><body><main><header><div><h1>Workspace settings</h1><p>Choose what this launcher can access on its next start.</p></div><span class="tag">Local operator</span></header>
<section><h2>Primary workspace</h2><code id="root">Loading…</code><p id="current"></p></section>
<section id="running-section" hidden><h2>Running connector — additional roots</h2><p id="running-profile"></p><p id="running-help">These folders are available now. Launch-only arguments are not automatically saved. Import them into the next-launch draft, then review and save.</p><ul class="paths" id="running-projects"></ul><button id="import-running" type="button">Include running project roots in draft</button></section>
<div id="editor" hidden>
<section><label for="profile">Next-launch access profile</label><select id="profile"><option value="">Keep existing default</option><option value="safe">Safe</option><option value="full">Full</option><option value="unrestricted">Unrestricted</option></select><p id="profile-help"></p></section>
<section><h2 id="projects-title">Additional projects</h2><p id="projects-help">Saved independent absolute project folder roots, on any accessible drive. These are restored on the next Safe, Full or legacy launch.</p><ul class="paths" id="projects"></ul><div class="row"><input id="project-input" aria-label="Project directory" placeholder="Absolute project path"><button id="project-browse">Browse</button><button id="project-add">Add project</button></div></section>
<section><h2 id="hosts-title">Unrestricted host scopes</h2><p id="hosts-help">Used only in Unrestricted. Ordinary project grants do not automatically become broad host scopes. Add the directories you intend to authorize here.</p><ul class="paths" id="hosts"></ul><div class="row"><input id="host-input" aria-label="Host directory" placeholder="Absolute directory path"><button id="host-browse">Browse</button><button id="host-add">Add scope</button></div></section>
<section><h2>Shell and Git runtime</h2><p>Use automatic platform discovery or configure exact executable files. These settings do not enable Bash or unrestricted environment inheritance.</p><label for="bash-runtime">Bash runtime</label><select id="bash-runtime"><option value="auto">Automatic</option><option value="native-bash">Native Bash</option><option value="wsl">WSL (Windows)</option></select><label for="bash-executable">Custom Bash executable (optional)</label><input id="bash-executable" placeholder="Automatic discovery"><label for="git-executable">Custom Git executable (optional)</label><input id="git-executable" placeholder="Automatic discovery"></section>
<section><p id="dirty">No unsaved changes.</p><div class="actions"><button id="discard">Discard</button><button id="review" class="primary">Review changes</button></div></section></div>
<p role="status" aria-live="polite" id="message"></p><button id="reload" hidden>Reload saved settings</button>
<section id="global-editor" hidden><h2>Global preferences</h2><p>These defaults apply to this OS user across workspaces. Existing workspace overrides and capability gates still apply.</p><label class="check"><input type="checkbox" id="auto-update"> Check for stable updates at startup</label><label class="check"><input type="checkbox" id="default-probe"> Enable the default local service probe for eligible workspaces</label><div class="actions"><button id="global-discard">Discard</button><button id="global-save" class="primary">Save global preferences</button></div><p id="global-message" role="status" aria-live="polite"></p></section></main>
<dialog id="folder" aria-labelledby="folder-title"><h2 id="folder-title">Select directory</h2><div id="folder-locations" class="locations" aria-label="Drives and locations"></div><label for="folder-path">Location</label><div class="row"><input id="folder-path"><button id="folder-go">Go</button><button id="folder-up">Up</button></div><p id="folder-error" role="status"></p><div class="browse-list" id="folder-list"></div><div class="actions"><button id="folder-cancel">Cancel</button><button id="folder-select" class="primary">Select this folder</button></div></dialog>
<dialog id="confirm" aria-labelledby="review-title"><h2 id="review-title">Review exact changes</h2><p>These canonical directories will be saved for the next manual start. The running connector will not change.</p><pre id="review-text"></pre><div class="actions"><button id="cancel">Cancel</button><button id="save" class="primary">Save reviewed settings</button></div></dialog>
<script nonce="NONCE">
const sessionKey='codexpro-local-operator';
let key=location.hash.slice(1);
try{
  if(/^[a-f0-9]{64}$/.test(key))sessionStorage.setItem(sessionKey,key);
  else if(!key)key=sessionStorage.getItem(sessionKey)||'';
}catch{}
history.replaceState(null,'',location.pathname);
const $=id=>document.getElementById(id);
let saved, draft, reviewId, folderTarget, folderPath, busy=false, globalSaved, globalBusy=false, folderRevision=0, folderSession=0;
const tell=(msg,error=false)=>{$('message').textContent=msg;$('message').classList.toggle('error',error)};
async function api(route,body){const options={headers:{Authorization:'Bearer '+key}};if(body!==undefined){options.method='POST';options.headers['Content-Type']='application/json';options.body=JSON.stringify(body)}const res=await fetch('/api/'+route,options);const value=await res.json();if(res.status===401){key='';try{sessionStorage.removeItem(sessionKey)}catch{}}if(!res.ok)throw Error(value.error||'Request failed');return value}
const copy=x=>JSON.parse(JSON.stringify(x));
function render(){for(const [field,id] of [['projects','projects'],['hosts','hosts']]){const list=$(id);list.replaceChildren();for(const [index,value] of draft[field].entries()){const li=document.createElement('li'), code=document.createElement('code'),button=document.createElement('button');code.textContent=value;button.textContent='Remove';button.setAttribute('aria-label','Remove '+value);button.onclick=()=>{draft[field].splice(index,1);render()};li.append(code,button);list.append(li)}if(!draft[field].length){const li=document.createElement('li');li.className='empty';li.textContent='No additional directories';list.append(li)}}
$('profile').value=draft.profile;$('profile').querySelector('[value=""]').disabled=Boolean(saved.selection.profile);
$('bash-runtime').value=draft.runtime.bashRuntime;$('bash-runtime').querySelector('[value="wsl"]').disabled=saved.platform!=='win32';
$('bash-executable').value=draft.runtime.bashExecutable;$('git-executable').value=draft.runtime.gitExecutable;
$('projects-title').textContent=draft.profile==='unrestricted'?'Projects saved for Safe / Full':'Additional projects';
$('hosts-title').textContent=draft.profile==='unrestricted'?'Additional projects and host directories (active)':'Unrestricted host scopes';
$('hosts-help').textContent=draft.profile==='unrestricted'?'Add your extra project folders here. This exact list is restored on the next Unrestricted start.':'Used only in Unrestricted. Ordinary project grants do not automatically become broad host scopes.';
$('profile-help').textContent=draft.profile==='unrestricted'?'Use the host scopes below to authorize additional directories. Saved projects are retained for other profiles.':draft.profile==='full'?'Expanded native access within exact project roots.':draft.profile==='safe'?'Restricted access within configured workspaces.':'Keep the existing default and its independent Bash settings.';
const dirty=JSON.stringify(draft)!==JSON.stringify(saved.selection);$('dirty').textContent=dirty?'Unsaved changes.':'No unsaved changes.';$('review').disabled=busy||!dirty;$('discard').disabled=busy||!dirty;renderRunning()}
function renderRunning(){const live=saved.running;$('running-section').hidden=!live;if(!live)return;$('running-profile').textContent='Active access profile: '+live.profile;const list=$('running-projects');list.replaceChildren();for(const value of live.projects){const li=document.createElement('li'),code=document.createElement('code');code.textContent=value;li.append(code);list.append(li)}if(!live.projects.length){const li=document.createElement('li');li.textContent='No running additional roots';list.append(li)}$('running-help').textContent=live.profile==='unrestricted'?'These are running host scopes, not ordinary project grants. Review the separate host-scope list below; no scope is copied automatically.':'These folders are available now. Launch-only arguments are not automatically saved. Include them in the next-launch draft, then review and save.';$('import-running').hidden=live.profile==='unrestricted';$('import-running').disabled=live.profile==='unrestricted'||!live.projects.some(value=>!draft.projects.includes(value));}
$('import-running').onclick=()=>{if(!saved.running||saved.running.profile==='unrestricted')return;const merged=[...new Set([...draft.projects,...saved.running.projects])];if(merged.length>32)return tell('At most 32 directories. Remove unwanted entries first.',true);draft.projects=merged;render();tell('Running project roots added to draft. Review and save to persist them.')};
async function load(){try{saved=await api('state');draft=copy(saved.selection);$('root').textContent=saved.root;$('current').textContent='Saved profile: '+(draft.profile||'Default / legacy')+' · Changes apply on next start.';$('editor').hidden=false;$('reload').hidden=true;render();tell('')}catch(e){tell(e.message+' Open a new local settings session from the launcher (o).',true)}}
function add(field,id){const input=$(id),value=input.value.trim();if(!value)return tell('Enter a directory or choose Browse.',true);if(draft[field].includes(value))return tell('Directory is already listed.',true);if(draft[field].length>=32)return tell('At most 32 directories.',true);draft[field].push(value);input.value='';render();tell('')}
$('project-add').onclick=()=>add('projects','project-input');$('host-add').onclick=()=>add('hosts','host-input');
$('profile').onchange=()=>{draft.profile=$('profile').value;render()};
$('bash-runtime').onchange=()=>{draft.runtime.bashRuntime=$('bash-runtime').value;render()};
for(const [id,field] of [['bash-executable','bashExecutable'],['git-executable','gitExecutable']])$(id).oninput=()=>{draft.runtime[field]=$(id).value;render()};
$('discard').onclick=()=>{draft=copy(saved.selection);render();tell('Edits discarded.')};
function invalidateFolder(message){
  folderRevision++;folderPath=undefined;
  $('folder-select').disabled=true;$('folder-up').disabled=true;
  $('folder-list').replaceChildren();$('folder-error').textContent=message;
}
async function browse(value){
  invalidateFolder('Loading directories…');
  const request=folderRevision;
  const current=()=>request===folderRevision&&$('folder').open;
  try{
    const data=await api('folders?path='+encodeURIComponent(value||''));
    if(!current())return;
    folderPath=data.path;$('folder-path').value=data.path;$('folder-up').disabled=!data.parent;$('folder-up').onclick=()=>browse(data.parent);$('folder-list').replaceChildren();
    for(const dir of data.directories){const button=document.createElement('button');button.textContent=dir.name;button.onclick=()=>browse(dir.path);$('folder-list').append(button)}
    const ineligible=data.path===saved.root||(folderTarget==='project-input'&&(data.path===data.driveRoot||data.path===data.home));
    $('folder-error').textContent=ineligible?'Choose a different, exact directory.':data.truncated?'Showing the first 200 directories. Enter a more specific location.':'';$('folder-select').disabled=ineligible;
  }catch(e){if(current()){$('folder-error').textContent=e.message;$('folder-select').disabled=true}}
}
async function openFolder(id){folderTarget=id;folderPath=undefined;const session=++folderSession;const current=()=>session===folderSession&&$('folder').open;$('folder-list').replaceChildren();$('folder-locations').replaceChildren();$('folder-path').value=$(id).value||'';$('folder').showModal();invalidateFolder('Choose a drive or location, or enter an absolute folder path.');const locationRequest=folderRevision;try{const data=await api('locations');if(!current())return;for(const dir of data.locations){const button=document.createElement('button');button.textContent=dir.name;button.onclick=()=>browse(dir.path);$('folder-locations').append(button)}}catch(e){if(current()&&locationRequest===folderRevision)$('folder-error').textContent=e.message}if(current()&&locationRequest===folderRevision&&$(id).value)browse($(id).value)}
$('project-browse').onclick=()=>openFolder('project-input');$('host-browse').onclick=()=>openFolder('host-input');$('folder-go').onclick=()=>browse($('folder-path').value);
$('folder-path').oninput=()=>invalidateFolder('Resolve the entered location with Go or Enter.');
$('folder-path').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();browse($('folder-path').value)}};
$('folder').addEventListener('close',()=>{if(!$('folder').open){folderSession++;folderRevision++;folderPath=undefined}});
$('folder-cancel').onclick=()=>$('folder').close();$('folder-select').onclick=()=>{if(!folderPath||$('folder-select').disabled)return;$(folderTarget).value=folderPath;$('folder').close()};
$('review').onclick=async()=>{busy=true;render();try{const result=await api('review',{revision:saved.revision,...draft});reviewId=result.id;$('review-text').textContent='Profile: '+(result.selection.profile||'Default / legacy')+'\n\nProjects:\n'+(result.selection.projects.join('\n')||'(none)')+'\n\nUnrestricted scopes:\n'+(result.selection.hosts.join('\n')||'(none)');$('review-text').textContent+='\n\nBash runtime: '+result.selection.runtime.bashRuntime+'\nBash executable: '+(result.selection.runtime.bashExecutable||'Automatic')+'\nGit executable: '+(result.selection.runtime.gitExecutable||'Automatic');$('confirm').showModal();tell('')}catch(e){tell(e.message,true);$('reload').hidden=false}finally{busy=false;render()}};
$('cancel').onclick=()=>{$('confirm').close();reviewId=null};
$('save').onclick=async()=>{$('save').disabled=true;try{await api('save',{id:reviewId});$('confirm').close();await load();tell('Saved. Your next manual codexpro start restores these selections. Press o again to refresh the main dashboard.')}catch(e){$('confirm').close();tell(e.message,true);$('reload').hidden=false}finally{$('save').disabled=false;reviewId=null}};
function globalDraft(){return {autoUpdateEnabled:$('auto-update').checked,localServiceProbeEnabled:$('default-probe').checked}}
function globalDirty(){return globalSaved&&JSON.stringify(globalDraft())!==JSON.stringify(globalSaved.selection)}
function renderGlobals(){if(!globalSaved)return;$('auto-update').disabled=globalBusy;$('default-probe').disabled=globalBusy;$('global-save').disabled=globalBusy||!globalDirty();$('global-discard').disabled=globalBusy||!globalDirty()}
async function loadGlobals(){try{globalSaved=await api('global');$('auto-update').checked=globalSaved.selection.autoUpdateEnabled;$('default-probe').checked=globalSaved.selection.localServiceProbeEnabled;$('global-editor').hidden=false;renderGlobals()}catch(e){$('global-editor').hidden=false;$('global-message').textContent=e.message;$('auto-update').disabled=true;$('default-probe').disabled=true;$('global-save').disabled=true;$('global-discard').disabled=true}}
$('auto-update').onchange=renderGlobals;$('default-probe').onchange=renderGlobals;
$('global-discard').onclick=()=>{$('auto-update').checked=globalSaved.selection.autoUpdateEnabled;$('default-probe').checked=globalSaved.selection.localServiceProbeEnabled;renderGlobals();$('global-message').textContent='Global edits discarded.'};
$('global-save').onclick=async()=>{globalBusy=true;renderGlobals();try{await api('global',{revision:globalSaved.revision,...globalDraft()});await loadGlobals();if(saved&&draft&&JSON.stringify(draft)===JSON.stringify(saved.selection))await load();$('global-message').textContent='Global defaults saved. Reopen the main dashboard to refresh inherited workspace defaults.'}catch(e){$('global-message').textContent=e.message}finally{globalBusy=false;renderGlobals()}};
$('reload').onclick=load;window.addEventListener('beforeunload',e=>{if((saved&&draft&&JSON.stringify(draft)!==JSON.stringify(saved.selection))||globalDirty()){e.preventDefault();e.returnValue=''}});
load();loadGlobals();
</script></body></html>`;

export async function startLocalProjectSettings(rootInput, runningAccess) {
  const root=canonical(rootInput);
  const rootIdentity=directoryIdentity(root);
  // Runtime roots are display/import candidates only, never implicit saved grants.
  const running=runningAccess && Array.isArray(runningAccess.allowedRoots) ? {profile:runningAccess.accessProfile??'unknown',projects:[...new Set(runningAccess.allowedRoots.filter(dir=>typeof dir==='string'&&path.isAbsolute(dir)&&!samePath(dir,root)))]} : null;
  const key=randomBytes(32).toString('hex');
  const nonce=randomBytes(16).toString('hex');
  const expires=Date.now()+30*60_000;
  let pending=null;
  let base;
  function state() {
    const profile=readWorkspaceProfile(root);
    return {root,platform:process.platform,running,revision:revision(profile),selection:{profile:profile.accessProfile??'',projects:profile.allowedRoots??[],hosts:profile.hostScopeRoots??[],runtime:runtimeSelection(profile)}};
  }
  function validate(body) {
    if(directoryIdentity(root)!==rootIdentity)fail('Primary workspace identity changed. Reopen the launcher.',409);
    const current=readWorkspaceProfile(root);
    if(body.revision!==revision(current))fail('Saved settings changed. Reload and review again.',409);
    if(!profiles.includes(body.profile) && !(body.profile===''&&!current.accessProfile))fail('Invalid access profile.');
    const projects=directories(body.projects,root,current);
    const hosts=directories(body.hosts,root,current,true);
    return {profile:body.profile,projects,hosts,runtime:validateRuntime(body.runtime,current)};
  }
  function send(res,status,value){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value))}
  const server=http.createServer({requestTimeout:10000,headersTimeout:5000,maxHeaderSize:8192},async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    try {
      if(req.headers.host!==new URL(base).host || req.socket.remoteAddress!=='127.0.0.1')fail('Local listener only.',403);
      if(Date.now()>expires)fail('Local operator session expired.',401);
      const url=new URL(req.url,base);
      if(req.method==='GET'&&url.pathname==='/'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(page.replaceAll('NONCE',nonce));return;}
      const supplied=Buffer.from(req.headers.authorization??'');
      const expected=Buffer.from('Bearer '+key);
      if(supplied.length!==expected.length || !timingSafeEqual(supplied,expected))fail('Local operator authentication required.',401);
      if(req.headers.origin&&req.headers.origin!==base)fail('Untrusted browser origin.',403);
      if(req.method==='GET'&&url.pathname==='/api/state'){send(res,200,state());return;}
      if(req.method==='GET'&&url.pathname==='/api/global'){const {revision,selection}=globalPreferences();send(res,200,{revision,selection});return;}
      if(req.method==='GET'&&url.pathname==='/api/locations'){
        const current=readWorkspaceProfile(root);
        const candidates=process.platform==='win32'?Array.from({length:26},(_,i)=>String.fromCharCode(65+i)+':'+path.sep):[path.parse(root).root];
        const locations=[];
        for(const candidate of [...candidates,os.homedir(),path.dirname(root),root]){
          try{const dir=canonical(candidate);if(!protectedDirectory(dir,current)&&!locations.some(item=>samePath(item.path,dir)))locations.push({name:dir,path:dir});}catch{/* unavailable location */}
        }
        send(res,200,{locations});return;
      }
      if(req.method==='GET'&&url.pathname==='/api/folders'){
        const current=readWorkspaceProfile(root), dir=canonical(url.searchParams.get('path')||root);
        if(protectedDirectory(dir,current))fail('Protected directory cannot be browsed.');
        const result=[];let truncated=false,seen=0;const handle=fs.opendirSync(dir);
        try{for(let entry;(entry=handle.readSync())!==null;){if(++seen>5000||result.length>=200){truncated=true;break;}if(entry.isDirectory()&&!entry.isSymbolicLink()){const candidate=path.join(dir,entry.name);if(!protectedDirectory(candidate,current))result.push({name:entry.name,path:candidate});}}}finally{handle.closeSync()}
        result.sort((a,b)=>a.name.localeCompare(b.name));
        send(res,200,{path:dir,parent:path.dirname(dir)===dir?null:path.dirname(dir),driveRoot:path.parse(dir).root,home:os.homedir(),directories:result,truncated});return;
      }
      if(req.method!=='POST'||req.headers.origin!==base||!/^application\/json(?:;|$)/i.test(req.headers['content-type']??''))fail('Invalid local request.',403);
      const body=await readBody(req);
      if(!body||typeof body!=='object'||Array.isArray(body))fail('Invalid request.');
      if(url.pathname==='/api/global'){
        const current=globalPreferences();
        if(body.revision!==current.revision)fail('Global preferences changed. Reopen settings before saving.',409);
        if(typeof body.autoUpdateEnabled!=='boolean'||typeof body.localServiceProbeEnabled!=='boolean')fail('Invalid global preferences.');
        updateSettingsJson(current.file, raw=>{
          if(revision(raw??{})!==body.revision)throw new SettingsConflictError('Global preferences changed. Reload before saving.');
          return {...raw,autoUpdateEnabled:body.autoUpdateEnabled,localServiceProbeEnabled:body.localServiceProbeEnabled};
        });
        send(res,200,{saved:true});return;
      }
      if(url.pathname==='/api/review'){
        const selection=validate(body);pending={id:randomBytes(16).toString('hex'),selection,identities:reviewIdentities(selection,readWorkspaceProfile(root)),revision:body.revision,expires:Date.now()+120000};
        send(res,200,{id:pending.id,selection});return;
      }
      if(url.pathname==='/api/save'){
        const review=pending;
        if(!review||review.id!==body.id)fail('Review is no longer current. Review the changes again.',409);
        pending=null;
        if(review.expires<Date.now())fail('Review expired. Review the changes again.',409);
        const selection=validate({revision:review.revision,...review.selection});
        if(JSON.stringify(selection)!==JSON.stringify(review.selection)||JSON.stringify(reviewIdentities(selection,readWorkspaceProfile(root)))!==JSON.stringify(review.identities))fail('Directory or executable identity changed. Review again.',409);
        const existing=readWorkspaceProfile(root);
        if(revision(existing)!==review.revision)throw new SettingsConflictError();
        const {updatedAt,profilePath,allowedRoots,hostScopeRoots,accessProfile,bashRuntime,bashExecutable,gitExecutable,...rest}=existing;
        const next={...rest,...(selection.profile?{accessProfile:selection.profile}:{}),...(selection.projects.length?{allowedRoots:selection.projects}:{}),...(selection.hosts.length?{hostScopeRoots:selection.hosts}:{}),...(selection.profile==='safe'&&existing.bash==='full'?{bash:'safe'}:{}),...(selection.runtime.bashRuntime!=='auto'?{bashRuntime:selection.runtime.bashRuntime}:{}),...(selection.runtime.bashExecutable?{bashExecutable:selection.runtime.bashExecutable}:{}),...(selection.runtime.gitExecutable?{gitExecutable:selection.runtime.gitExecutable}:{})};
        saveWorkspaceProfile(root,next,existing);
        send(res,200,{saved:true});return;
      }
      fail('Not found.',404);
    }catch(error){send(res,error instanceof SettingsConflictError?409:error.status??400,{error:error instanceof Error?error.message:'Invalid request'});}
  });
  server.maxConnections=16;
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
  base='http://127.0.0.1:'+server.address().port;
  server.unref();
  let closed=false;
  const close=()=>{if(closed)return;closed=true;clearTimeout(expiryTimer);pending=null;server.close();server.closeAllConnections();};
  const expiryTimer=setTimeout(close,Math.max(0,expires-Date.now()));expiryTimer.unref();
  return {url:base+'/#'+key,close};
}
