import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { selectRelease, selectNewestRelease, verifyReleaseBytes, autoUpdateEnabled, runAutoUpdate } from './auto-update.mjs';
import { assertNoPackageUpdate } from '../dist/updateGuard.js';
const base=fs.mkdtempSync(path.join(os.tmpdir(),'codexpro-auto-update-'));
const packageRoot=path.join(base,'node_modules','codexpro-full');
const userHome=path.join(base,'home');
fs.mkdirSync(packageRoot,{recursive:true});
fs.mkdirSync(userHome);
const file='codexpro-full-0.36.0.tgz';
const url='https://github.com/PracticalSwan/codexpro/releases/download/v0.36.0/'+file;
const release={tag_name:'v0.36.0',draft:false,prerelease:false,assets:[{name:file,browser_download_url:url},{name:file+'.sha256',browser_download_url:url+'.sha256'}]};
const bytes=Buffer.from('fixture package');
const sha=createHash('sha256').update(bytes).digest('hex');
const sidecar=Buffer.from(sha+'  '+file+'\n');
try {
  assert.equal(autoUpdateEnabled(userHome),true);
  assert.equal(selectRelease(release,'0.35.0').version,'0.36.0');
  assert.equal(selectNewestRelease([{...release,tag_name:'v0.99.0',prerelease:true},release],'0.35.3').version,'0.36.0');
  assert.throws(()=>selectNewestRelease(release,'0.35.3'));
  assert.equal(selectRelease(release,'0.36.0'),null);
  assert.equal(selectRelease(release,'0.37.0'),null);
  assert.equal(selectRelease({...release,prerelease:true},'0.35.0'),null);
  assert.throws(()=>selectRelease({...release,assets:[{name:file,browser_download_url:'https://evil.example/'+file}]},'0.35.0'));
  assert.throws(()=>selectRelease({...release,assets:release.assets.map(a=>({...a,browser_download_url:'https://evil.example/'+a.name}))},'0.35.0'));
  assert.equal(verifyReleaseBytes(selectRelease(release,'0.35.0'),bytes,sidecar),sha);
  assert.throws(()=>verifyReleaseBytes(selectRelease(release,'0.35.0'),Buffer.from('bad'),sidecar));
  assert.throws(()=>verifyReleaseBytes(selectRelease(release,'0.35.0'),bytes,Buffer.from(sha+'  other.tgz')));
  let installs=0,fetches=0,active=false,installed=false;
  const deps={globalRoot:()=>path.dirname(packageRoot),busy:()=>active,read:async(u)=>{fetches++;return u.includes('/releases?')?Buffer.from(JSON.stringify([release])):u.endsWith('.sha256')?sidecar:bytes;},preflight:()=>{},install:()=>{installs++;installed=true;},identity:()=>installed?{packageName:'codexpro-full',version:'0.36.0',channel:'release',revision:'a'.repeat(40)}:{packageName:'codexpro-full',version:'0.35.0',channel:'main',revision:'b'.repeat(40)}};
  const opts={packageRoot,userHome,enabled:true,deps};
  assert.equal((await runAutoUpdate({...opts,enabled:false})).state,'disabled');assert.equal(fetches,0);
  assert.equal((await runAutoUpdate({...opts,packageRoot:path.join(base,'source')})).state,'not_global');assert.equal(fetches,0);
  active=true;assert.equal((await runAutoUpdate(opts)).state,'deferred');assert.equal(installs,0);assert.equal(fetches,0);active=false;
  const lock=path.join(path.dirname(packageRoot),'.codexpro-full-update.lock');
  fs.writeFileSync(lock,'another owner',{flag:'wx'});
  assert.equal((await runAutoUpdate(opts)).state,'locked');assert.equal(fs.readFileSync(lock,'utf8'),'another owner');
  assert.throws(()=>assertNoPackageUpdate(packageRoot),/update lock/);
  assert.equal((await runAutoUpdate({...opts,enabled:false})).state,'locked');
  fs.unlinkSync(lock);assert.doesNotThrow(()=>assertNoPackageUpdate(packageRoot));
  const invalid={...deps,read:async(u)=>u.endsWith('.tgz')?Buffer.from('wrong'):deps.read(u)};
  assert.equal((await runAutoUpdate({...opts,deps:invalid})).state,'unavailable');assert.equal(installs,0);
  const noUpdate={...deps,read:async()=>Buffer.from(JSON.stringify([{...release,tag_name:'v0.34.1'}]))};
  assert.equal((await runAutoUpdate({...opts,deps:noUpdate})).state,'current');
  let busyChecks=0;const lateBusy={...deps,busy:()=>++busyChecks===3};
  assert.equal((await runAutoUpdate({...opts,deps:lateBusy})).state,'deferred');assert.equal(installs,0);
  // Same source revision can have a changed package version or build channel.
  // Revalidate every identity field both after download and before installation.
  for (const changedAt of [2,3]) {
    for (const change of [{version:'0.37.0'},{channel:'release'},{packageName:'other-package'}]) {
      let identityChecks=0;
      const changed={...deps,identity:()=>{
        const current=deps.identity();
        return ++identityChecks>=changedAt?{...current,...change}:current;
      }};
      assert.equal((await runAutoUpdate({...opts,deps:changed})).state,'deferred');
      assert.equal(installs,0);
    }
  }
  const failing={...deps,install:()=>{throw Error('npm failed');}};
  assert.equal((await runAutoUpdate({...opts,deps:failing})).state,'failed');
  assert.equal((await runAutoUpdate(opts)).state,'locked');
  assert.throws(()=>assertNoPackageUpdate(packageRoot),/update lock/);
  // Simulate explicit operator recovery of this exact test-owned lock after inspection.
  fs.unlinkSync(lock);
  assert.equal((await runAutoUpdate(opts)).state,'updated');assert.equal(installs,1);assert.equal(fs.existsSync(lock),false);
  assert.equal((await runAutoUpdate(opts)).state,'current');
  const cli=path.join(path.dirname(fileURLToPath(import.meta.url)),'codexpro.mjs');
  const run=(args)=>{const r=spawnSync(process.execPath,[cli,...args],{cwd:base,env:{...process.env,CODEXPRO_HOME:userHome},encoding:'utf8'});assert.equal(r.status,0,r.stderr+r.stdout);return r.stdout;};
  // Keep unrelated preferences and default on, then persist opt-out and opt-in.
  fs.writeFileSync(path.join(userHome,'user-preferences.json'),JSON.stringify({localServiceProbeEnabled:true}));
  assert.equal(JSON.parse(run(['settings','user-default'])).autoUpdateEnabled,true);
  run(['settings','user-default','--auto-update','off']);assert.equal(autoUpdateEnabled(userHome),false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(userHome,'user-preferences.json'),'utf8')).localServiceProbeEnabled,true);
  run(['settings','user-default','--auto-update','on']);assert.equal(autoUpdateEnabled(userHome),true);
  fs.writeFileSync(path.join(userHome,'user-preferences.json'),'{bad');assert.equal(autoUpdateEnabled(userHome),false);
  // Real npm replacement in an isolated prefix; no registry requests or user global package writes.
  const prefix=path.join(base,'isolated-prefix');fs.mkdirSync(prefix);
  const fixture=path.join(base,'package-fixture');fs.mkdirSync(fixture);
  fs.mkdirSync(path.join(fixture,'dist'));
  const npmEnv={...process.env,npm_config_prefix:prefix,npm_config_offline:'true',npm_config_audit:'false',npm_config_fund:'false'};
  const npmCli=path.join(path.dirname(process.execPath),'node_modules','npm','bin','npm-cli.js');
  const runNpm=(args)=>{
    const win=process.platform==='win32';
    const result=spawnSync(win?process.execPath:'npm',win?[npmCli,...args]:args,{cwd:base,env:npmEnv,encoding:'utf8',timeout:30000});
    assert.equal(result.status,0,result.stderr+result.stdout);return result.stdout.trim();
  };
  const npmRoot=runNpm(['root','-g']);
  assert.equal(path.resolve(npmRoot),path.resolve(prefix,...(process.platform==='win32'?['node_modules']:['lib','node_modules'])));
  const packed=(version,channel,engines)=>{
    fs.writeFileSync(path.join(fixture,'package.json'),JSON.stringify({name:'codexpro-full',version,files:['dist'],...(engines?{engines}:{})}));
    fs.writeFileSync(path.join(fixture,'dist','build-metadata.json'),JSON.stringify({packageName:'codexpro-full',version,channel,revision:'c'.repeat(40)}));
    const info=JSON.parse(runNpm(['pack','--ignore-scripts','--json','--pack-destination',base,fixture]))[0];
    return path.join(base,info.filename);
  };
  const oldPack=packed('0.35.0','main'),newPack=packed('0.36.0','release');
  runNpm(['install','-g','--ignore-scripts','--no-audit','--no-fund',oldPack]);
  const actualRoot=path.join(npmRoot,'codexpro-full');
  const oldPref=process.env.npm_config_prefix,oldOffline=process.env.npm_config_offline;
  process.env.npm_config_prefix=prefix;process.env.npm_config_offline='true';
  fs.writeFileSync(path.join(userHome,'user-preferences.json'),JSON.stringify({autoUpdateEnabled:true}));
  try {
    const target=fs.readFileSync(newPack);
    const checksum=Buffer.from(createHash('sha256').update(target).digest('hex')+'  '+file);
    const result=await runAutoUpdate({packageRoot:actualRoot,userHome,enabled:true,deps:{busy:()=>false,read:async u=>u===url?target:u===url+'.sha256'?checksum:Buffer.from(JSON.stringify([release]))}});
    assert.equal(result.state,'updated',JSON.stringify(result));
    assert.equal(JSON.parse(fs.readFileSync(path.join(actualRoot,'package.json'),'utf8')).version,'0.36.0');
    assert.equal(fs.existsSync(path.join(npmRoot,'.codexpro-full-update.lock')),false);
    const incompatible=packed('0.37.0','release',{node:'>=999'});
    const incompatibleFile=path.basename(incompatible);
    const incompatibleUrl='https://github.com/PracticalSwan/codexpro/releases/download/v0.37.0/'+incompatibleFile;
    const incompatibleRelease={tag_name:'v0.37.0',draft:false,prerelease:false,assets:[{name:incompatibleFile,browser_download_url:incompatibleUrl},{name:incompatibleFile+'.sha256',browser_download_url:incompatibleUrl+'.sha256'}]};
    const incompatibleBytes=fs.readFileSync(incompatible);
    const incompatibleSidecar=Buffer.from(createHash('sha256').update(incompatibleBytes).digest('hex')+'  '+incompatibleFile);
    const refused=await runAutoUpdate({packageRoot:actualRoot,userHome,enabled:true,deps:{busy:()=>false,read:async u=>u===incompatibleUrl?incompatibleBytes:u===incompatibleUrl+'.sha256'?incompatibleSidecar:Buffer.from(JSON.stringify([incompatibleRelease]))}});
    assert.equal(refused.state,'unavailable',JSON.stringify(refused));
    assert.equal(JSON.parse(fs.readFileSync(path.join(actualRoot,'package.json'),'utf8')).version,'0.36.0');
    assert.equal(fs.existsSync(path.join(npmRoot,'.codexpro-full-update.lock')),false,'incompatible engine must not leave a replacement lock');
  }finally{
    if(oldPref===undefined)delete process.env.npm_config_prefix;else process.env.npm_config_prefix=oldPref;
    if(oldOffline===undefined)delete process.env.npm_config_offline;else process.env.npm_config_offline=oldOffline;
  }
  console.log('auto-update smoke passed (including isolated real npm replacement)');
} finally {
  // This fixture owns only the exact newly created base; it never uses user state.
  fs.rmSync(base,{recursive:true,force:true,maxRetries:8,retryDelay:100});
}
