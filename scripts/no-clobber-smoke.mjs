import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
const dist=path.resolve(process.argv[2]||"dist");
const {loadConfig}=await import(pathToFileURL(path.join(dist,"config.js")));
const {PathGuard,WorkspaceManager}=await import(pathToFileURL(path.join(dist,"guard.js")));
const {writeTextFile}=await import(pathToFileURL(path.join(dist,"fsOps.js")));
const parent=await fsp.realpath(os.tmpdir());
const root=await fsp.mkdtemp(path.join(parent,"codexpro-no-clobber-"));
const identity=await fsp.lstat(root);
const config=loadConfig(["--root",root,"--allow-root",root,"--write","workspace","--bash","off"]);
const workspace=new WorkspaceManager(config).defaultWorkspace();
const guard=new PathGuard(config);
const target=path.join(root,"target.txt");
const originalRename=fsp.rename, originalLink=fsp.link, originalOpen=fsp.open;
let injected=false;
function competitor(file){
  const result=spawnSync(process.execPath,["-e","require('node:fs').writeFileSync(process.argv[1], 'competing content', {flag:'wx'})",file],{encoding:"utf8",windowsHide:true,timeout:5000});
  assert.equal(result.status,0,result.stderr);
}
try{
  // Insert a real second-process creator at the exact publication boundary.
  fsp.rename=async(from,to)=>{if(path.resolve(to)===target&&!injected){competitor(target);injected=true;}return originalRename(from,to);};
  fsp.link=async(from,to)=>{if(path.resolve(to)===target&&!injected){competitor(target);injected=true;}return originalLink(from,to);};
  await assert.rejects(()=>writeTextFile(config,guard,workspace,"target.txt","candidate",{overwrite:false}),/EEXIST|already exists|conflict/i);
  assert(injected);
  assert.equal(await fsp.readFile(target,"utf8"),"competing content");
  assert.deepEqual(await fsp.readdir(root),["target.txt"]);
  fsp.rename=originalRename;fsp.link=originalLink;
  const success=await writeTextFile(config,guard,workspace,"normal.txt","new file",{overwrite:false});
  assert.equal(success.existed,false);
  assert.equal(await fsp.readFile(path.join(root,"normal.txt"),"utf8"),"new file");
  let collidingTemp;
  fsp.open=async(file,flags,...rest)=>{
    if(flags==="wx"&&String(file).includes(".codexpro-")&&!collidingTemp){
      collidingTemp=String(file);competitor(collidingTemp);
    }
    return originalOpen(file,flags,...rest);
  };
  await assert.rejects(()=>writeTextFile(config,guard,workspace,"collision.txt","candidate",{overwrite:false}),/EEXIST|already exists|conflict/i);
  assert(collidingTemp);
  assert.equal(await fsp.readFile(collidingTemp,"utf8"),"competing content");
  await assert.rejects(fsp.stat(path.join(root,"collision.txt")),{code:"ENOENT"});
  console.log("no-clobber publication and staging ownership smoke passed");
}finally{
  fsp.rename=originalRename;fsp.link=originalLink;fsp.open=originalOpen;
  const st=await fsp.lstat(root);assert.equal(st.dev,identity.dev);assert.equal(st.ino,identity.ino);assert.equal(await fsp.realpath(root),root);
  for(const entry of await fsp.readdir(root,{withFileTypes:true})){const file=path.join(root,entry.name);assert(entry.isFile());assert(!(await fsp.lstat(file)).isSymbolicLink());}
  await fsp.rm(root,{recursive:true,maxRetries:5,retryDelay:50});
}
