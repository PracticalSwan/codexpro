// Shared, synchronous settings persistence for the launcher, HTTP server and
// local operator editor. Short critical sections never execute user commands.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const MAX_BYTES = 1024 * 1024;
const WINDOWS_SHARING_RETRY_CODES = new Set(['EPERM','EACCES','EBUSY']);
const retryWait = new Int32Array(new SharedArrayBuffer(4));
function retryWindowsSharing(operation) {
  const deadline=performance.now()+5000;
  for(let attempt=0;;attempt++){
    try{return operation();}
    catch(error){
      const remaining=deadline-performance.now();
      if(process.platform!=='win32'||!WINDOWS_SHARING_RETRY_CODES.has(error?.code)||attempt>=29||remaining<=0)throw error;
      Atomics.wait(retryWait,0,0,Math.min(250,25*(attempt+1),remaining));
    }
  }
}
const samePath = (a,b) => path.relative(a,b) === '';
const identity = (stat) => {
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1n || stat.ino === 0n) {
    throw new Error('Settings storage is not an independently owned regular file.');
  }
  return [stat.dev,stat.ino,stat.birthtimeNs].map(String).join(':');
};
const version = (stat) => [identity(stat),stat.size,stat.mtimeNs,stat.ctimeNs].map(String).join(':');
function missing(error) { return error?.code === 'ENOENT'; }
function inspect(file) {
  try {
    const stat=fs.lstatSync(file,{bigint:true});
    identity(stat);
    return stat;
  } catch(error) {
    if(missing(error))return null;
    throw error;
  }
}
function readSnapshot(file) {
  const before=inspect(file);
  if(!before)return {value:null,version:null};
  if(before.size>BigInt(MAX_BYTES))throw new Error('Settings file exceeds the size limit.');
  const fd=fs.openSync(file,'r');
  try {
    if(version(fs.fstatSync(fd,{bigint:true}))!==version(before))throw new Error('Settings changed while reading; retry.');
    const bounded=Buffer.allocUnsafe(Number(before.size)+1);
    let length=0;
    while(length<bounded.length){const read=fs.readSync(fd,bounded,length,bounded.length-length,null);if(!read)break;length+=read;}
    if(length!==Number(before.size))throw new SettingsConflictError('Settings changed while reading; retry.');
    const bytes=bounded.subarray(0,length);
    const after=inspect(file);
    if(!after||version(after)!==version(before)||version(fs.fstatSync(fd,{bigint:true}))!==version(before))throw new Error('Settings changed while reading; retry.');
    let value;
    try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes));}catch{throw new Error('Settings file is malformed; repair it locally before saving.');}
    if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Settings file must contain an object.');
    return {value,version:version(before)};
  } finally {fs.closeSync(fd);}
}
export function readSettingsJson(file) { return retryWindowsSharing(()=>readSnapshot(file)).value; }

// Lock contention is reported instead of stealing a lock with uncertain
// ownership. A crash can leave a lock; the operator must verify and recover it.
export class SettingsConflictError extends Error {
  constructor(message='Settings changed elsewhere. Reload before saving.') {super(message);this.name='SettingsConflictError';}
}
export function updateSettingsJson(file, update) {
  if(!path.isAbsolute(file))throw new Error('Settings storage requires an absolute path.');
  const logicalParent=path.dirname(file);
  fs.mkdirSync(logicalParent,{recursive:true,mode:0o700});
  const parent=fs.realpathSync.native(logicalParent);
  const parentStat=fs.statSync(parent,{bigint:true});
  if(!parentStat.isDirectory()||parentStat.ino===0n)throw new Error('Settings directory identity is unavailable.');
  const parentIdentity=[parentStat.dev,parentStat.ino,parentStat.birthtimeNs].map(String).join(':');
  const target=path.join(parent,path.basename(file));
  const lock=target+'.lock';
  function assertParent(){
    const current=fs.realpathSync.native(logicalParent);
    const stat=fs.statSync(current,{bigint:true});
    if(!samePath(current,parent)||[stat.dev,stat.ino,stat.birthtimeNs].map(String).join(':')!==parentIdentity)throw new Error('Settings directory identity changed.');
  }
  function assertOwned(name,owned){
    assertParent();
    const current=inspect(name);
    if(!current||identity(current)!==owned)throw new Error('Settings temporary file identity changed; retained for local review.');
  }
  function removeOwned(name,owned){assertOwned(name,owned);fs.unlinkSync(name);}
  let lockFd;
  try{lockFd=fs.openSync(lock,'wx',0o600);}
  catch(error){if(error?.code==='EEXIST')throw new SettingsConflictError('Settings storage is busy. Retry after the other save finishes.');throw error;}
  let lockIdentity,temp,tempIdentity;
  try {
    lockIdentity=identity(fs.fstatSync(lockFd,{bigint:true}));
    fs.writeFileSync(lockFd,JSON.stringify({pid:process.pid,createdAt:new Date().toISOString()}));
    fs.closeSync(lockFd);lockFd=undefined;
    const before=retryWindowsSharing(()=>{
      assertOwned(lock,lockIdentity);
      return readSnapshot(target);
    });
    const next=update(before.value);
    if(next===undefined)return;
    assertOwned(lock,lockIdentity);
    const current=inspect(target);
    if((current?version(current):null)!==before.version)throw new SettingsConflictError();
    if(next===null){if(current)fs.unlinkSync(target);return;}
    const bytes=Buffer.from(JSON.stringify(next,null,2)+'\n','utf8');
    if(bytes.length>MAX_BYTES)throw new Error('Settings file exceeds the size limit.');
    temp=target+'.'+randomUUID()+'.tmp';
    const fd=fs.openSync(temp,'wx',0o600);
    try{tempIdentity=identity(fs.fstatSync(fd,{bigint:true}));fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}
    finally{fs.closeSync(fd);}
    // Windows scanners and other readers can briefly prevent replacement.
    // Revalidate on every retry, never overwrite an intervening external edit.
    retryWindowsSharing(()=>{
      assertOwned(lock,lockIdentity);assertOwned(temp,tempIdentity);
      const last=inspect(target);
      if((last?version(last):null)!==before.version)throw new SettingsConflictError();
      fs.renameSync(temp,target);temp=undefined;
    });
  } finally {
    if(lockFd!==undefined)fs.closeSync(lockFd);
    try{if(temp&&tempIdentity)removeOwned(temp,tempIdentity);}
    finally{if(lockIdentity)removeOwned(lock,lockIdentity);}
  }
}
