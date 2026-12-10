import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import nativeFs from 'node:fs';
import { readSettingsJson, updateSettingsJson } from './settings-storage.mjs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import net from 'node:net';
import { pathToFileURL } from 'node:url';
import { createScratch, removeScratch } from '../dist/scratchSafety.js';
import { readWorkspaceProfile, saveWorkspaceProfile, profilePathForRoot } from '../dist/profileStore.js';
import { startLocalProjectSettings } from './local-project-settings.mjs';
import { resolveBashRuntime } from '../dist/bashOps.js';
import { withWindowsExclusiveLock } from './windows-exclusive-lock.mjs';

const scratch=await createScratch();
const originalHome=process.env.CODEXPRO_HOME;
const launcher=path.resolve('scripts/codexpro.mjs');
let editor,child,browser;
try {
  const dirs={};
  for(const name of ['primary','project with spaces','other-project','private-state','host-scope']){
    const dir=path.join(scratch.root,name);await fs.mkdir(dir);dirs[name]=await fs.realpath(dir);
  }
  const root=dirs.primary, project=dirs['project with spaces'], other=dirs['other-project'], home=dirs['private-state'], host=dirs['host-scope'];
  const extraProjects=[];
  for(let i=1;i<=5;i++){const dir=path.join(scratch.root,'external project '+i+(i===5?path.delimiter+' literal':''));await fs.mkdir(dir);extraProjects.push(await fs.realpath(dir));}
  const runningProjects=[project,other,...extraProjects];
  process.env.CODEXPRO_HOME=home;
  await fs.writeFile(path.join(home,'user-preferences.json'),JSON.stringify({autoUpdateEnabled:false,examplePreservedPreference:42}));
  const port=await new Promise((resolve,reject)=>{const s=net.createServer();s.on('error',reject);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});
  const fixtureCredential=randomBytes(32).toString('hex');
  saveWorkspaceProfile(root,{accessProfile:'full',hostScopeRoots:[host],tunnel:'none',port:String(port),mode:'agent',bash:'off',write:'off',toolMode:'minimal',token:fixtureCredential});
  // Simulate an antivirus or a sharing violation at the atomic replacement
  // boundary; do not allow a retry to overwrite an independent external edit.
  const storageFixture=path.join(home,'storage-fixture.json');
  updateSettingsJson(storageFixture,()=>({value:1}));
  const rename=nativeFs.renameSync;
  if(process.platform==='win32'){
    let attempts=0;
    try{
      nativeFs.renameSync=(from,to)=>{
        if(to===storageFixture&&++attempts<=2)throw Object.assign(new Error('fixture sharing violation'),{code:'EBUSY'});
        return rename(from,to);
      };
      updateSettingsJson(storageFixture,()=>({value:2}));
      assert.equal(attempts,3);
      assert.deepEqual(readSettingsJson(storageFixture),{value:2});
      attempts=0;
      nativeFs.renameSync=(from,to)=>{
        if(to===storageFixture&&++attempts===1){
          nativeFs.writeFileSync(storageFixture,JSON.stringify({value:999}));
          throw Object.assign(new Error('fixture sharing violation'),{code:'EPERM'});
        }
        return rename(from,to);
      };
      assert.throws(()=>updateSettingsJson(storageFixture,()=>({value:3})),/settings changed elsewhere/i);
      assert.deepEqual(readSettingsJson(storageFixture),{value:999});
      assert.equal(attempts,1);
    }finally{nativeFs.renameSync=rename;}
    // A real exclusive Windows handle can also prevent the initial snapshot
    // read, before the replacement retry loop is reached.
    await withWindowsExclusiveLock(storageFixture,1800,async()=>{
      assert.throws(()=>nativeFs.readFileSync(storageFixture),error=>['EBUSY','EPERM','EACCES'].includes(error.code));
      const program=`import {updateSettingsJson} from ${JSON.stringify(pathToFileURL(path.resolve('scripts/settings-storage.mjs')).href)}; updateSettingsJson(process.argv[1],current=>({value:current.value+1}));`;
      const writer=spawn(process.execPath,['--input-type=module','-e',program,storageFixture],{windowsHide:true,stdio:['ignore','pipe','pipe']});
      let errors='';writer.stderr.on('data',chunk=>{errors+=String(chunk);});
      const timer=setTimeout(()=>writer.kill(),10000);
      try{const [code,signal]=await once(writer,'close');assert.equal(code,0,`exclusive-handle writer failed (${signal??''}): ${errors}`);}
      finally{clearTimeout(timer);}
    });
    assert.deepEqual(readSettingsJson(storageFixture),{value:1000});
  }
  await fs.writeFile(storageFixture,Buffer.from([123,34,120,34,58,34,255,34,125]));
  assert.throws(()=>readSettingsJson(storageFixture),/malformed/i);
  assert.throws(()=>updateSettingsJson(storageFixture,()=>({value:4})),/malformed/i);
  assert.ok(!(await fs.readdir(home)).some(name=>name.endsWith('.lock')||name.endsWith('.tmp')));
  console.log('Settings storage retry, independent edit protection, malformed UTF-8 rejection and cleanup passed');
  const profileFile=profilePathForRoot(root);
  const initialBytes=await fs.readFile(profileFile);
  const lockFile=profileFile+'.lock';
  await fs.writeFile(lockFile,JSON.stringify({pid:process.pid}),{flag:'wx'});
  try{
    assert.throws(()=>saveWorkspaceProfile(root,{...readWorkspaceProfile(root),toolCards:false}),/settings.*busy/i);
    const cliEnv=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^CODEXPRO_|^CODEBASE_BRIDGE_/i.test(key)));
    cliEnv.CODEXPRO_HOME=home;
    const blocked=spawnSync(process.execPath,[launcher,'settings','set','--root',root,'--tunnel','none','--bash','off'],{cwd:root,env:cliEnv,encoding:'utf8',timeout:10000,windowsHide:true});
    assert.notEqual(blocked.status,0);
    assert.match(blocked.stderr+blocked.stdout,/settings.*busy/i);
    assert.deepEqual(await fs.readFile(profileFile),initialBytes);
  }finally{await fs.unlink(lockFile);}
  const stale=readWorkspaceProfile(root);
  saveWorkspaceProfile(root,{...stale,toolCards:false},stale);
  assert.throws(()=>saveWorkspaceProfile(root,{...stale,toolCards:true},stale),/settings changed elsewhere/i);
  const latest=readWorkspaceProfile(root);
  assert.equal(latest.toolCards,false);
  const {toolCards:_fixtureOnly,...restored}=latest;
  saveWorkspaceProfile(root,restored,latest);
  assert.ok(!(await fs.readdir(path.dirname(profileFile))).some(name=>name.endsWith('.lock')||name.endsWith('.tmp')));
  console.log('Shared settings lock, independent CLI contention, compare-and-save and atomic cleanup passed');
  // Copying an explicit expanded profile must not manufacture a legacy Full
  // Bash grant in a different workspace or overwrite its existing Bash choice.
  const sourceBeforeReuse=readWorkspaceProfile(root);
  saveWorkspaceProfile(root,{...sourceBeforeReuse,bash:'full'},sourceBeforeReuse);
  try{
    const reuseEnv=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^CODEXPRO_|^CODEBASE_BRIDGE_/i.test(key)));
    reuseEnv.CODEXPRO_HOME=home;
    const reuse=()=>{
      const result=spawnSync(process.execPath,[launcher,'settings','use','--root',other,'--from-root',root],{cwd:other,env:reuseEnv,encoding:'utf8',timeout:10000,windowsHide:true});
      assert.equal(result.status,0,result.stderr);
      return readWorkspaceProfile(other);
    };
    const copied=reuse();
    assert.equal(copied.accessProfile,undefined);
    assert.equal(copied.hostScopeRoots,undefined);
    assert.notEqual(copied.bash,'full','copy must not manufacture legacy Full Bash');
    saveWorkspaceProfile(other,{...copied,bash:'off',allowedRoots:[project]},copied);
    const reused=reuse();
    assert.equal(reused.bash,'off');
    assert.deepEqual(reused.allowedRoots,[project]);
  }finally{saveWorkspaceProfile(root,sourceBeforeReuse,readWorkspaceProfile(root));}
  console.log('Explicit expanded-profile reuse does not transfer Full Bash or change destination scope');
  const runningHealth=await checkStart([root,...runningProjects],runningProjects.flatMap(dir=>['--project',dir]));
  assert.deepEqual(readWorkspaceProfile(root).allowedRoots??[],[],'launch-only projects must not mutate saved settings');
  editor=await startLocalProjectSettings(root,runningHealth);
  const url=new URL(editor.url),base=url.origin,operatorKey=url.hash.slice(1);
  const get=async(route,auth=operatorKey,origin)=>fetch(base+'/api/'+route,{headers:{Authorization:'Bearer '+auth,...(origin?{Origin:origin}:{})}});
  const post=async(route,body,auth=operatorKey,origin=base)=>fetch(base+'/api/'+route,{method:'POST',headers:{Authorization:'Bearer '+auth,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await get('state',fixtureCredential)).status,401);
  assert.equal((await get('state',operatorKey,'https://untrusted.example')).status,403);
  const initial=await (await get('state')).json();
  assert.equal(initial.root,root);
  assert.deepEqual(initial.running,{profile:'full',projects:runningProjects});
  const locations=await (await get('locations')).json();
  assert.ok(locations.locations.some(item=>item.path===path.parse(root).root));
  assert.ok(locations.locations.some(item=>item.path===root));
  assert.equal((await get('locations',fixtureCredential)).status,401);
  const malformed=await fetch(base+'/api/review',{method:'POST',headers:{Authorization:'Bearer '+operatorKey,Origin:base,'Content-Type':'application/json'},body:Buffer.from([123,34,120,34,58,34,0xff,34,125])});
  assert.equal(malformed.status,400);assert.match((await malformed.json()).error,/UTF-8/);
  assert.deepEqual(initial.selection,{profile:'full',projects:[],hosts:[host],runtime:{bashRuntime:'auto',bashExecutable:'',gitExecutable:''}});
  assert.equal(JSON.stringify(initial).includes(fixtureCredential),false);
  for(const invalid of [[root],['relative'],[home],[project,project],[path.join(scratch.root,'missing')]]){
    assert.equal((await post('review',{revision:initial.revision,profile:'full',projects:invalid,hosts:[host]})).status,400);
  }
  assert.equal((await post('review',{revision:initial.revision,profile:'full',projects:[project],hosts:[host]},fixtureCredential)).status,401);
  assert.equal((await post('review',{revision:initial.revision,profile:'full',projects:[project],hosts:[host]},operatorKey,'https://untrusted.example')).status,403);
  const globals=await (await get('global')).json();
  assert.deepEqual(globals.selection,{autoUpdateEnabled:false,localServiceProbeEnabled:false});
  assert.equal((await post('global',{revision:globals.revision,...globals.selection},fixtureCredential)).status,401);
  assert.equal((await post('global',{revision:globals.revision,autoUpdateEnabled:'false',localServiceProbeEnabled:false})).status,400);
  assert.equal((await post('review',{revision:initial.revision,...initial.selection,runtime:{bashRuntime:'auto',bashExecutable:'relative'}})).status,400);
  assert.equal((await post('review',{revision:initial.revision,...initial.selection,runtime:{gitExecutable:root}})).status,400);
  const moved=path.join(scratch.root,'moved-project');
  const identityReview=await (await post('review',{revision:initial.revision,profile:'full',projects:[project],hosts:[host]})).json();
  await fs.rename(project,moved);
  await fs.mkdir(project);
  try { assert.equal((await post('save',{id:identityReview.id})).status,409); }
  finally { await fs.rmdir(project); await fs.rename(moved,project); }
  const folders=await (await get('folders?path='+encodeURIComponent(scratch.root))).json();
  assert.ok(folders.directories.some(d=>d.path===project));
  assert.ok(!folders.directories.some(d=>d.path===home));
  const reviewed=await (await post('review',{revision:initial.revision,profile:'full',projects:[project,other],hosts:[host]})).json();
  assert.deepEqual(readWorkspaceProfile(root).allowedRoots??[],[]);
  assert.equal((await post('save',{id:'stale-review'})).status,409);
  assert.equal((await post('save',{id:reviewed.id})).status,200);
  assert.deepEqual(readWorkspaceProfile(root).allowedRoots,[project,other]);
  assert.deepEqual(readWorkspaceProfile(root).hostScopeRoots,[host]);
  assert.equal(readWorkspaceProfile(root).token,fixtureCredential);
  assert.equal((await post('save',{id:reviewed.id})).status,409);
  assert.equal((await post('review',{revision:initial.revision,profile:'full',projects:[project],hosts:[host]})).status,409);
  console.log('Local operator authentication, canonical validation, exact review, persistence and stale conflicts passed');

  async function checkStart(expected, extraArgs=[]) {
    const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^CODEXPRO_|^CODEBASE_BRIDGE_/i.test(key)));
    env.CODEXPRO_HOME=home;
    child=spawn(process.execPath,[launcher,'start',...extraArgs],{cwd:root,env,stdio:['pipe','pipe','pipe']});
    let output='';child.stdout.on('data',d=>{output+=String(d)});child.stderr.on('data',d=>{output+=String(d)});
    const exited=once(child,'exit');
    try {
      const until=Date.now()+15000;let health;
      while(Date.now()<until&&child.exitCode===null){try{const response=await fetch('http://127.0.0.1:'+port+'/healthz',{headers:{Authorization:'Bearer '+fixtureCredential},signal:AbortSignal.timeout(1000)});if(response.ok){health=await response.json();break;}}catch{}await new Promise(r=>setTimeout(r,150));}
      assert.ok(health,'Plain start failed: '+output.slice(-3000));
      assert.deepEqual([...health.allowedRoots].sort(),[...expected].sort());
      assert.equal(health.accessProfile,'full');
      if(process.env.CODEXPRO_SETTINGS_PLAYWRIGHT && expected.length===3){
        const {chromium}=await import(pathToFileURL(process.env.CODEXPRO_SETTINGS_PLAYWRIGHT).href);
        const b=await chromium.launch({executablePath:process.env.CODEXPRO_SETTINGS_CHROMIUM||undefined,headless:true});
        try{
          const p=await b.newPage();
          const dashboard=new URL('http://127.0.0.1:'+port+'/');
          dashboard.searchParams.set('codexpro_token',fixtureCredential);
          dashboard.hash='local-settings='+url.port+'.'+operatorKey;
          await p.goto(dashboard.href);
          const link=p.locator('[data-local-settings-link]');
          await link.waitFor();
          assert.equal(await link.getAttribute('href'),editor.url);
          assert.equal(new URL(p.url()).hash,'#profile');
          assert.equal(new URL(p.url()).searchParams.has('codexpro_token'),false);
          assert.equal(await p.locator('[data-access-editor]').isVisible(),false);
          const refreshed=p.waitForNavigation({waitUntil:'domcontentloaded'});
          await p.locator('[data-refresh-profile]').click();
          await refreshed;
          await link.waitFor();
          assert.equal(await link.getAttribute('href'),editor.url,'refresh must retain the launcher-issued local editor handoff');
          assert.equal(new URL(p.url()).hash,'#profile');
          assert.equal(new URL(p.url()).searchParams.has('codexpro_token'),false);
          const popup=p.waitForEvent('popup');await link.click();const localPage=await popup;
          await localPage.locator('#editor').waitFor();
          assert.equal(await localPage.locator('#projects li').count(),2);
          console.log('Launcher status page local-editor handoff passed');
        }finally{await b.close()}
      }
      return health;
    } finally {
      if(child.exitCode===null)child.stdin.end('q\n');
      const timer=setTimeout(()=>{if(child.exitCode===null)child.kill('SIGTERM')},5000);
      await exited;clearTimeout(timer);child=undefined;
    }
  }
  await checkStart([root,project,other]);
  if(process.env.CODEXPRO_SETTINGS_PLAYWRIGHT){
    const {chromium}=await import(pathToFileURL(process.env.CODEXPRO_SETTINGS_PLAYWRIGHT).href);
    browser=await chromium.launch({executablePath:process.env.CODEXPRO_SETTINGS_CHROMIUM||undefined,headless:true});
    const context=await browser.newContext({viewport:{width:1280,height:900}});
    const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(editor.url);await page.locator('#editor').waitFor();
    assert.equal(new URL(page.url()).hash,'');
    assert.equal(await page.locator('#projects li').count(),2);
    await page.reload();
    await page.locator('#editor').waitFor({timeout:5000});
    assert.equal(await page.locator('#running-projects li').count(),7);
    assert.equal(await page.locator('#import-running').isDisabled(),false);
    await page.locator('#project-input').fill('');
    await page.locator('#project-browse').click();
    await page.locator('#folder-locations button').first().waitFor();
    assert.equal(await page.locator('#folder-select').isDisabled(),true);
    await page.locator('#folder-path').fill(other);
    await page.locator('#folder-path').press('Enter');
    await page.waitForFunction(()=>!document.querySelector('#folder-select').disabled);
    await page.locator('#folder-select').click();
    assert.equal(await page.locator('#project-input').inputValue(),other);
    assert.equal(new URL(page.url()).hash,'');
    assert.equal(await page.locator('#projects li').count(),2);
    assert.equal(await page.evaluate(()=>localStorage.length),0);
    const unauthorized=await context.newPage();
    await unauthorized.goto(base+'/');
    await unauthorized.waitForFunction(()=>document.querySelector('#message').textContent.includes('authentication required'));
    assert.equal(await unauthorized.locator('#editor').isVisible(),false);
    await unauthorized.close();
    // Deliver a previous folder response after a newer navigation completes.
    // The browser must never replace the current selection with stale data.
    let releaseOlder,markOlderReady;
    const olderGate=new Promise(resolve=>{releaseOlder=resolve;});
    const olderReady=new Promise(resolve=>{markOlderReady=resolve;});
    await page.evaluate(()=>{
      const original=Response.prototype.json;
      window.folderResponses=[];
      Response.prototype.json=async function(){const data=await original.call(this);if(new URL(this.url).pathname==='/api/folders')window.folderResponses.push(data.path);return data;};
    });
    const folderPattern='**/api/folders?*';
    const reorderFolders=async route=>{
      if(new URL(route.request().url()).searchParams.get('path')===project){const response=await route.fetch();markOlderReady();await olderGate;await route.fulfill({response});}
      else await route.continue();
    };
    await page.route(folderPattern,reorderFolders);
    try{
      await page.locator('#project-input').fill(project);
      await page.locator('#project-browse').click();
      await Promise.race([olderReady,page.waitForTimeout(5000).then(()=>{throw Error('Older folder request did not arrive');})]);
      await page.locator('#folder-path').fill(other);
      await page.locator('#folder-go').click();
      await page.waitForFunction(expected=>document.querySelector('#folder-path').value===expected&&!document.querySelector('#folder-select').disabled,other);
      releaseOlder();
      await page.waitForFunction(expected=>window.folderResponses.includes(expected),project);
      assert.equal(await page.locator('#folder-path').inputValue(),other,'older folder response must not replace the latest directory');
      await page.locator('#folder-select').click();
      assert.equal(await page.locator('#project-input').inputValue(),other);
    }finally{releaseOlder();await page.unroute(folderPattern,reorderFolders);}
    // Editing the address must invalidate the previous canonical selection.
    // Enter should resolve the typed path, not silently select the old folder.
    await page.locator('#project-input').fill(project);
    await page.locator('#project-browse').click();
    await page.waitForFunction(()=>!document.querySelector('#folder-select').disabled);
    await page.locator('#folder-path').fill(other);
    assert.equal(await page.locator('#folder-select').isDisabled(),true,'unresolved address must not select the previous directory');
    await page.locator('#folder-path').press('Enter');
    await page.waitForFunction(expected=>document.querySelector('#folder-path').value===expected&&!document.querySelector('#folder-select').disabled,other);
    await page.locator('#folder-select').click();
    assert.equal(await page.locator('#project-input').inputValue(),other);
    await page.locator('#projects button').first().click();
    assert.equal(await page.locator('#import-running').isDisabled(),false);
    await page.locator('#import-running').click();
    assert.equal(await page.locator('#projects li').count(),7);
    assert.deepEqual(readWorkspaceProfile(root).allowedRoots,[project,other],'import must never persist before review');
    await page.locator('#review').click();await page.locator('#confirm').waitFor();
    for(const dir of runningProjects)assert.ok((await page.locator('#review-text').textContent()).includes(dir));
    await page.locator('#save').click();await page.waitForFunction(()=>document.querySelector('#message').textContent.startsWith('Saved.'));
    assert.deepEqual([...readWorkspaceProfile(root).allowedRoots].sort(),[...runningProjects].sort());
    await checkStart([root,...runningProjects]);
    console.log('Seven launch-only independent roots, including a literal path delimiter, imported, reviewed, persisted and restored');
    for(const dir of extraProjects)await page.getByRole('button',{name:'Remove '+dir,exact:true}).click();
    await page.locator('#review').click();await page.locator('#confirm').waitFor();await page.locator('#save').click();await page.waitForFunction(()=>document.querySelector('#message').textContent.startsWith('Saved.'));

    assert.equal(await page.locator('#projects li').count(),2);
    await page.getByRole('button',{name:'Remove '+project,exact:true}).click();
    await page.locator('#project-input').fill(project);
    await page.locator('#project-browse').click();
    await page.waitForFunction(()=>!document.querySelector('#folder-select').disabled&&document.querySelector('#folder-path').value.length>0);
    await page.locator('#folder-select').click();
    await page.locator('#project-add').click();
    assert.equal(await page.locator('#projects li').count(),2);
    await page.getByRole('button',{name:'Remove '+project,exact:true}).click();
    const native=resolveBashRuntime({bashRuntime:'auto'});
    assert.ok(native.available);
    await page.locator('#bash-runtime').selectOption('native-bash');
    await page.locator('#bash-executable').fill(native.executable);
    await page.locator('#review').click();await page.locator('#confirm').waitFor();
    assert.match(await page.locator('#review-text').textContent(),/other-project/);
    await page.locator('#save').click();
    await page.waitForFunction(()=>document.querySelector('#message').textContent.startsWith('Saved.'));
    assert.deepEqual(readWorkspaceProfile(root).allowedRoots,[other]);
    assert.equal(readWorkspaceProfile(root).bashRuntime,'native-bash');
    assert.equal(readWorkspaceProfile(root).bashExecutable,await fs.realpath(native.executable));
    await page.locator('#global-editor').waitFor();
    await page.locator('#default-probe').check();
    await page.locator('#global-discard').click();
    assert.equal(await page.locator('#default-probe').isChecked(),false);
    await page.locator('#default-probe').check();
    await page.locator('#global-save').click();
    await page.waitForFunction(()=>document.querySelector('#global-message').textContent.startsWith('Global defaults saved.'));
    const savedGlobals=JSON.parse(await fs.readFile(path.join(home,'user-preferences.json'),'utf8'));
    assert.deepEqual(savedGlobals,{autoUpdateEnabled:false,examplePreservedPreference:42,localServiceProbeEnabled:true});
    await page.locator('#default-probe').uncheck();
    const globalSave=page.waitForResponse(r=>r.url().endsWith('/api/global')&&r.request().method()==='POST');
    await page.locator('#global-save').click();
    assert.equal((await globalSave).status(),200);
    await page.waitForFunction(()=>document.querySelector('#global-save').disabled);
    assert.equal((await (await get('global')).json()).selection.localServiceProbeEnabled,false);
    for(const width of [1280,768,390]){await page.setViewportSize({width,height:850});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);assert.ok((await page.screenshot()).length>1000);}
    assert.deepEqual(errors,[]);
    await context.close();await browser.close();browser=undefined;
    console.log('Browser directory browse/add/remove, runtime preferences, global defaults, discard, exact review, save and responsive rendering passed');
  } else {
    const global=await (await get('global')).json();
    assert.equal((await post('global',{revision:global.revision,...global.selection,localServiceProbeEnabled:true})).status,200);
    assert.equal((await post('global',{revision:global.revision,...global.selection})).status,409);
    const refreshed=await (await get('global')).json();
    assert.equal((await post('global',{revision:refreshed.revision,...refreshed.selection,localServiceProbeEnabled:false})).status,200);
    const current=await (await get('state')).json();
    const remove=await (await post('review',{revision:current.revision,profile:'full',projects:[other],hosts:[host]})).json();
    assert.equal((await post('save',{id:remove.id})).status,200);
  }
  await checkStart([root,other]);
  assert.deepEqual(readWorkspaceProfile(root).hostScopeRoots,[host]);
  console.log('Plain launcher start restored the saved additional projects; removal persisted across relaunch');
  // An unavailable saved directory must never be silently replaced or granted.
  // A one-off clear permits the operator to reach Settings and remove it.
  const relocated=path.join(scratch.root,'relocated-other');
  await fs.rename(other,relocated);
  try{
    const recoveryEnv=Object.fromEntries(Object.entries(process.env).filter(([key])=>!/^CODEXPRO_|^CODEBASE_BRIDGE_/i.test(key)));
    recoveryEnv.CODEXPRO_HOME=home;
    const rejected=spawnSync(process.execPath,[launcher,'start'],{cwd:root,env:recoveryEnv,encoding:'utf8',timeout:10000,windowsHide:true});
    assert.notEqual(rejected.status,0);
    assert.match(rejected.stderr+rejected.stdout,/Directory does not exist/i);
    await checkStart([root],['--clear-projects']);
    assert.deepEqual(readWorkspaceProfile(root).allowedRoots,[other]);
    const recovery=await (await get('state')).json();
    const reviewedRecovery=await (await post('review',{revision:recovery.revision,...recovery.selection,projects:[]})).json();
    assert.equal((await post('save',{id:reviewedRecovery.id})).status,200);
    assert.deepEqual(readWorkspaceProfile(root).allowedRoots??[],[]);
    await checkStart([root]);
    console.log('Unavailable project rejected; one-off launch and reviewed removal recovered ordinary start');
  }finally{await fs.rename(relocated,other);}
} finally {
  if(browser)await browser.close();
  if(child&&child.exitCode===null){child.stdin.end('q\n');await once(child,'exit');}
  editor?.close();
  if(originalHome===undefined)delete process.env.CODEXPRO_HOME;else process.env.CODEXPRO_HOME=originalHome;
  await removeScratch(scratch);
}
