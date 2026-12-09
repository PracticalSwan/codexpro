import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const REPO = 'https://github.com/PracticalSwan/codexpro';
// Discover strictly newer stable releases independently of the GitHub Latest designation.
const RELEASES = 'https://api.github.com/repos/PracticalSwan/codexpro/releases?per_page=30';
const HOSTS = new Set(['github.com','api.github.com','release-assets.githubusercontent.com','objects.githubusercontent.com']);
const PACKAGE = 'codexpro-full';
const LOCK = '.codexpro-full-update.lock';

function semver(value) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(value)) return null;
  return value.split('.').map(Number);
}

export function autoUpdateEnabled(userHome) {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(userHome,'user-preferences.json'),'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    return value.autoUpdateEnabled === undefined || value.autoUpdateEnabled === true;
  } catch (error) { return error?.code === 'ENOENT'; }
}

export function selectRelease(release,current) {
  const installed=semver(current);
  if (!installed) throw Error('Installed version is not a supported numeric release.');
  if (release?.draft !== false || release?.prerelease !== false) return null;
  const version=typeof release.tag_name==='string' && release.tag_name.startsWith('v') ? release.tag_name.slice(1) : '';
  const target=semver(version);
  if (!target) throw Error('Invalid stable release tag.');
  const first=target.findIndex((n,i)=>n!==installed[i]);
  if (first<0 || target[first]<installed[first]) return null;
  const file=PACKAGE+'-'+version+'.tgz';
  const url=REPO+'/releases/download/v'+version+'/'+file;
  for (const [name,expected] of [[file,url],[file+'.sha256',url+'.sha256']]) {
    const matches=Array.isArray(release.assets)?release.assets.filter(a=>a?.name===name):[];
    if (matches.length!==1 || matches[0].browser_download_url!==expected) throw Error('Missing or unexpected release asset.');
  }
  const digest=release.assets.find(a=>a.name===file).digest;
  if (digest!=null && !/^sha256:[a-f0-9]{64}$/i.test(digest)) throw Error('Unsupported release asset digest.');
  return {version,file,url,checksumUrl:url+'.sha256',digest:digest?.slice(7).toLowerCase()};
}

export function selectNewestRelease(releases,current) {
  if (!Array.isArray(releases) || releases.length > 30) throw Error('Invalid release list.');
  const eligible=releases.filter(item=>item?.draft===false && item?.prerelease===false && typeof item.tag_name==='string' && item.tag_name.startsWith('v') && semver(item.tag_name.slice(1)));
  eligible.sort((a,b)=>{
    const av=semver(a.tag_name.slice(1)),bv=semver(b.tag_name.slice(1));
    for(let i=0;i<3;i++) if(av[i]!==bv[i]) return bv[i]-av[i];
    return 0;
  });
  return eligible.length ? selectRelease(eligible[0],current) : null;
}

export function verifyReleaseBytes(release,bytes,sidecar) {
  const fields=sidecar.toString('utf8').trim().split(/[ \t]+/);
  if (fields.length!==2 || !/^[a-f0-9]{64}$/i.test(fields[0]) || fields[1].replace(/^\*/,'')!==release.file) throw Error('Invalid release checksum sidecar.');
  const sha=createHash('sha256').update(bytes).digest('hex');
  if (sha!==fields[0].toLowerCase() || (release.digest && sha!==release.digest)) throw Error('Release checksum mismatch.');
  return sha;
}

async function readRemote(value,maxBytes,timeoutMs) {
  const signal=AbortSignal.timeout(timeoutMs);
  let url=new URL(value);
  for (let redirects=0;redirects<=4;redirects++) {
    if (url.protocol!=='https:' || url.username || url.password || url.port || !HOSTS.has(url.hostname)) throw Error('Unexpected release download origin.');
    const response=await fetch(url,{redirect:'manual',credentials:'omit',signal,headers:{'User-Agent':'CodexPro-Full-auto-update','Accept':url.hostname==='api.github.com'?'application/vnd.github+json':'application/octet-stream'}});
    if ([301,302,303,307,308].includes(response.status)) {
      const next=response.headers.get('location');
      await response.body?.cancel();
      if (!next) throw Error('Release redirect missing destination.');
      url=new URL(next,url); continue;
    }
    if (!response.ok || !response.body) throw Error('Release request returned HTTP '+response.status+'.');
    const declared=Number(response.headers.get('content-length')||0);
    if (declared>maxBytes) {await response.body.cancel();throw Error('Release response exceeds size limit.');}
    const chunks=[];let total=0;
    for await (const chunk of response.body) {
      total+=chunk.length;
      if (total>maxBytes) throw Error('Release response exceeds size limit.');
      chunks.push(Buffer.from(chunk));
    }
    return Buffer.concat(chunks,total);
  }
  throw Error('Too many release redirects.');
}

function npm(args,timeout) {
  const cli=path.join(path.dirname(process.execPath),'node_modules','npm','bin','npm-cli.js');
  const win=process.platform==='win32';
  if (win && !fs.existsSync(cli)) throw Error('Matching Node npm CLI not found.');
  const result=spawnSync(win?process.execPath:'npm',win?[cli,...args]:args,{cwd:os.homedir(),encoding:'utf8',timeout,maxBuffer:2*1024*1024,windowsHide:true});
  // Do not forward npm output: it may include local paths or configuration.
  if (result.error || result.status!==0) throw Error('npm '+args[0]+' did not complete successfully.');
  return result.stdout.trim();
}

function samePath(a,b) {
  const real=p=>fs.realpathSync.native(p);
  const x=real(a),y=real(b);
  return process.platform==='win32'?x.toLowerCase()===y.toLowerCase():x===y;
}

function pidAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid<=0) return false;
  try {process.kill(pid,0);return true;} catch(error) {return error?.code!=='ESRCH';}
}

function recordsBusy(home) {
  const dir=path.join(home,'runtime');
  let entries;
  try {entries=fs.readdirSync(dir,{withFileTypes:true});} catch(error) {if(error?.code==='ENOENT')return false;throw error;}
  for (const entry of entries) {
    if (!entry.name.endsWith('.json')) continue;
    if (!entry.isFile()) return true;
    const record=JSON.parse(fs.readFileSync(path.join(dir,entry.name),'utf8'));
    if (!record || typeof record!=='object' || !Number.isSafeInteger(record.pid) || record.pid<=0) return true;
    if (pidAlive(record.pid) || pidAlive(record.runtimePid)) return true;
  }
  return false;
}

export function runtimeBusy(userHome) {
  // Both the standard home and an explicit alternate home are inspected.
  for (const home of new Set([userHome,path.join(os.homedir(),'.codexpro')])) if(recordsBusy(home))return true;
  return processInventoryBusy();
}

export function processInventoryBusy() {
  // Cover alternate-home, startup-in-progress and direct stdio/HTTP processes.
  // Unknown process inventory or inaccessible Node command lines defer updating.
  const win=process.platform==='win32';
  const command="[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); Get-CimInstance Win32_Process -ErrorAction Stop -Filter \"Name = 'node.exe' OR Name = 'nodejs.exe'\" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress";
  const result=spawnSync(win?'powershell.exe':'ps',win?['-NoProfile','-NonInteractive','-Command',command]:['-eo','pid=,comm=,args='],{encoding:'utf8',timeout:5000,maxBuffer:8*1024*1024,windowsHide:true});
  if(result.error || result.status!==0)throw Error('Process inventory unavailable.');
  let entries;
  if(win) {const parsed=JSON.parse(result.stdout.trim()||'[]');entries=Array.isArray(parsed)?parsed:[parsed];}
  else entries=result.stdout.split(/\r?\n/).map(line=>line.match(/^\s*(\d+)\s+(\S+)\s+(.*)$/)).filter(m=>m&&/^(?:node|nodejs|codexpro(?:-mcp(?:-http)?)?)$/.test(path.basename(m[2]))).map(m=>({ProcessId:Number(m[1]),CommandLine:m[3]}));
  if(!entries.some(entry=>Number(entry.ProcessId)===process.pid))throw Error('Incomplete process inventory.');
  return entries.some(entry=>Number(entry.ProcessId)!==process.pid && (!entry.CommandLine || /(?:codexpro[-_ ]?full|codexpro)[\\/](?:scripts[\\/]codexpro\.mjs|dist[\\/](?:http|stdio)\.js)|(?:^|[\s\\/])codexpro(?:-mcp(?:-http)?|\.mjs)?(?:[\s"'$]|$)/i.test(entry.CommandLine) || /[\\/]scripts[\\/]codexpro\.mjs(?:[\s"']|$)/i.test(entry.CommandLine)));
}

function installedIdentity(packageRoot) {
  const manifest=JSON.parse(fs.readFileSync(path.join(packageRoot,'package.json'),'utf8'));
  const meta=JSON.parse(fs.readFileSync(path.join(packageRoot,'dist','build-metadata.json'),'utf8'));
  if(meta.packageName!==manifest.name || meta.version!==manifest.version)throw Error('Installed build metadata does not match package.');
  return {packageName:manifest.name,version:manifest.version,channel:meta.channel,revision:meta.revision};
}

function sameBuildIdentity(a,b) {
  return a.packageName===b.packageName && a.version===b.version && a.channel===b.channel && a.revision===b.revision;
}

function removeOwnedFile(file,identity) {
  const current=fs.lstatSync(file);
  if (!current.isFile() || current.isSymbolicLink() || current.dev!==identity.dev || current.ino!==identity.ino) throw Error('Update cleanup identity changed; retained evidence.');
  fs.unlinkSync(file);
}

export async function runAutoUpdate({packageRoot,userHome,enabled,deps={}}) {
  const io={globalRoot:()=>npm(['root','-g'],5000),busy:()=>runtimeBusy(userHome),read:readRemote,preflight:file=>npm(['install','-g','--dry-run','--engine-strict=true','--force=false','--ignore-scripts','--no-audit','--no-fund',file],120000),install:file=>npm(['install','-g','--engine-strict=true','--force=false','--ignore-scripts','--no-audit','--no-fund',file],120000),identity:()=>installedIdentity(packageRoot),...deps};
  // Avoid invoking npm or networking for source trees and ordinary workspace launches.
  if (path.basename(packageRoot)!==PACKAGE || path.basename(path.dirname(packageRoot))!=='node_modules') return {state:'not_global'};
  const lock=path.join(path.dirname(packageRoot),LOCK);
  try {if(fs.lstatSync(packageRoot).isSymbolicLink())return {state:'not_global'};} catch(error){if(error?.code==='ENOENT')return {state:'not_global'};return {state:'unavailable'};}
  if(fs.existsSync(lock))return {state:'locked'};
  if(!enabled)return {state:'disabled'};
  let lockIdentity,scratch,scratchIdentity,archive,archiveIdentity,installStarted=false;
  let outcome;
  try {
    const globalRoot=io.globalRoot();
    if (!samePath(path.dirname(packageRoot),globalRoot)) return {state:'not_global'};
    try {
      const fd=fs.openSync(lock,'wx',0o600);
      try {lockIdentity=fs.fstatSync(fd);fs.writeFileSync(fd,JSON.stringify({pid:process.pid,createdAt:new Date().toISOString()}));}finally{fs.closeSync(fd);}
    }catch(error){if(error?.code==='EEXIST')return {state:'locked'};throw error;}
    if(io.busy()) {outcome={state:'deferred'};}
    else {
      const current=io.identity();
      if(current.packageName!==PACKAGE || !semver(current.version) || !['release','main'].includes(current.channel) || !/^[a-f0-9]{40,64}$/i.test(current.revision||'')) throw Error('Unverified installed build identity.');
      const releases=JSON.parse((await io.read(RELEASES,2*1024*1024,5000)).toString('utf8'));
      const release=selectNewestRelease(releases,current.version);
      if(!release) outcome={state:'current'};
      else {
        const [bytes,sidecar]=await Promise.all([io.read(release.url,32*1024*1024,20000),io.read(release.checksumUrl,4096,10000)]);
        const verifiedSha=verifyReleaseBytes(release,bytes,sidecar);
        // Recheck after downloading; never replace an installation with an active or uncertain runtime.
        if(io.busy() || !sameBuildIdentity(io.identity(),current) || !autoUpdateEnabled(userHome)) outcome={state:'deferred'};
        else {
          scratch=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),'codexpro-auto-update-'));
          scratchIdentity=fs.lstatSync(scratch);
          archive=path.join(scratch,release.file);
          const fd=fs.openSync(archive,'wx',0o600);
          try {archiveIdentity=fs.fstatSync(fd);fs.writeFileSync(fd,bytes);}finally{fs.closeSync(fd);}
          // Reject unsupported engines and failed dependency resolution before package replacement.
          io.preflight(archive);
          // Revalidate immediately before invoking npm and refuse changed preference or ownership.
          if (io.busy() || !samePath(path.dirname(packageRoot),io.globalRoot()) || !sameBuildIdentity(io.identity(),current) || !autoUpdateEnabled(userHome)) {
            outcome={state:'deferred'};
          } else {
            // Check the file identity and bytes again immediately before package replacement.
            const currentArchive=fs.lstatSync(archive);
            if(!currentArchive.isFile()||currentArchive.isSymbolicLink()||currentArchive.dev!==archiveIdentity.dev||currentArchive.ino!==archiveIdentity.ino||createHash('sha256').update(fs.readFileSync(archive)).digest('hex')!==verifiedSha)throw Error('Verified archive changed.');
            installStarted=true;io.install(archive);
            const actual=io.identity();
            if(actual.packageName!==PACKAGE || actual.version!==release.version || actual.channel!=='release' || !/^[a-f0-9]{40,64}$/i.test(actual.revision||'')) throw Error('Installed release identity could not be verified.');
            outcome={state:'updated',version:actual.version};
          }
        }
      }
    }
  } catch(error) {outcome={state:installStarted?'failed':'unavailable',reason:installStarted?'Installation or post-install verification failed.':'Update discovery or safety validation failed.'};}
  finally {
    try {
      if(archiveIdentity)removeOwnedFile(archive,archiveIdentity);
      if(scratchIdentity) {
        const now=fs.lstatSync(scratch);
        if(!now.isDirectory()||now.isSymbolicLink()||now.dev!==scratchIdentity.dev||now.ino!==scratchIdentity.ino)throw Error('Scratch identity changed.');
        fs.rmdirSync(scratch); // Empty, owned directory only; no recursive deletion.
      }
      // A failed package replacement leaves its lock as a fail-closed recovery marker.
      if(lockIdentity && !(installStarted && outcome?.state==='failed'))removeOwnedFile(lock,lockIdentity);
    } catch {outcome={state:'failed',reason:'Update cleanup could not be verified; retained evidence.'};}
  }
  return outcome;
}
