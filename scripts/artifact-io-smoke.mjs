import assert from "node:assert/strict";
import fs from "node:fs/promises"; import path from "node:path";
import { createScratch, removeScratch } from "../dist/scratchSafety.js";
import { applyWorkspacePolicy } from "../dist/policyOps.js";
import { loadConfig } from "../dist/config.js"; import { PathGuard } from "../dist/guard.js";
import { inspectArchive, extractArchive } from "../dist/archiveOps.js"; import { readDocument } from "../dist/documentOps.js"; import { exportWorkspaceFile } from "../dist/exportOps.js";
function zip(entries){ const locals=[],centrals=[]; let off=0; for(const e of entries){const name=Buffer.from(e.name);const data=Buffer.from(e.data??"");const l=Buffer.alloc(30);l.writeUInt32LE(0x04034b50,0);l.writeUInt16LE(20,4);l.writeUInt16LE(0,6);l.writeUInt16LE(0,8);l.writeUInt32LE(0,14);l.writeUInt32LE(data.length,18);l.writeUInt32LE(data.length,22);l.writeUInt16LE(name.length,26);locals.push(l,name,data);const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(0x0314,4);c.writeUInt16LE(20,6);c.writeUInt16LE(0,8);c.writeUInt16LE(0,10);c.writeUInt32LE(0,16);c.writeUInt32LE(data.length,20);c.writeUInt32LE(data.length,24);c.writeUInt16LE(name.length,28);c.writeUInt32LE(e.external??0,38);c.writeUInt32LE(off,42);centrals.push(c,name);off+=30+name.length+data.length;}const cd=Buffer.concat(centrals);const local=Buffer.concat(locals);const end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(cd.length,12);end.writeUInt32LE(local.length,16);return Buffer.concat([local,cd,end]); }
const scratch=await createScratch(); const root=scratch.root;
try { await fs.writeFile(path.join(root,"good.zip"),zip([{name:"a.txt",data:"hello"},{name:"nested/b.txt",data:"world"}])); await fs.writeFile(path.join(root,"bad.zip"),zip([{name:"../escape.txt",data:"bad"}]));
await fs.writeFile(path.join(root,"sample.docx"),zip([{name:"[Content_Types].xml",data:"<Types/>"},{name:"word/document.xml",data:'<w:document><w:body><w:p><w:r><w:t>Hello DOCX</w:t></w:r></w:p></w:body></w:document>'}]));
await fs.writeFile(path.join(root,"sample.pdf"),'%PDF-1.4\n1 0 obj<<>>endobj\n2 0 obj<< /Length 42 >>stream\nBT /F1 12 Tf 72 720 Td (Hello PDF) Tj ET\nendstream\nendobj\n%%EOF'); await fs.writeFile(path.join(root,"export.bin"),Buffer.from([1,2,3,4]));
const config={...loadConfig(["--root",root,"--allow-root",root]),maxArchiveEntries:10,maxArchiveExpandedBytes:1024*1024,maxArchiveCompressionRatio:20,maxDocumentBytes:1024*1024,maxDocumentOutputBytes:4000,artifactExportEnabled:false,maxExportBytes:1024}; const ws={id:"ws_artifact",root,openedAt:new Date().toISOString()};const guard=new PathGuard(config);
const manifest=await inspectArchive(config,guard,ws,"good.zip");assert.equal(manifest.entries.length,2);await assert.rejects(()=>inspectArchive(config,guard,ws,"bad.zip"),/traversal|unsafe|escape/i);assert.equal(await fs.stat(path.join(root,"escape.txt")).catch(()=>null),null);
 // Reject ambiguous Windows aliases in ZIP entries on Windows; use synthetic names only.
 if(process.platform==="win32"){
   for(const name of ["nested/.git /config","CON.txt","nested/trailing. /file.txt","nested/file.txt:stream"]){
     await fs.writeFile(path.join(root,"unsafe.zip"),zip([{name,data:"fixture"}]));
     await assert.rejects(()=>inspectArchive(config,guard,ws,"unsafe.zip"),/unsafe|alias|reserved|traversal/i);
   }
 }
 const extracted=await extractArchive(config,guard,ws,{archivePath:"good.zip",destination:"unzipped"});assert.equal(await fs.readFile(path.join(root,"unzipped","nested","b.txt"),"utf8"),"world");assert.equal(extracted.entries,2);await assert.rejects(()=>extractArchive(config,guard,ws,{archivePath:"good.zip",destination:"unzipped"}),/exists/i);
 await fs.writeFile(path.join(root,"collision.zip"),zip([{name:"file.txt",data:"fixture"},{name:"file.txt/nested.txt",data:"collision"}]));
 await assert.rejects(()=>extractArchive(config,guard,ws,{archivePath:"collision.zip",destination:"failed-extraction"}));
 assert.equal(await fs.stat(path.join(root,"failed-extraction")).catch(()=>null),null);
 assert.equal((await fs.readdir(root)).some(name=>name.startsWith("codexpro-scratch-")),false);
 const docx=await readDocument(config,guard,ws,{path:"sample.docx"});assert.equal(docx.format,"docx");assert(docx.text.includes("Hello DOCX"));const pdf=await readDocument(config,guard,ws,{path:"sample.pdf"});assert.equal(pdf.format,"pdf");assert(pdf.text.includes("Hello PDF"));
 await assert.rejects(()=>exportWorkspaceFile(config,guard,ws,{path:"export.bin"}),/disabled|capability/i);const exported=await exportWorkspaceFile({...config,artifactExportEnabled:true},guard,ws,{path:"export.bin"});assert.match(exported.uri,/^codexpro-export:\/\//);assert.equal(Buffer.from(exported.blob,"base64").length,4);await assert.rejects(()=>exportWorkspaceFile({...config,artifactExportEnabled:true},guard,ws,{path:".env"}),/blocked/i);
 const full=applyWorkspacePolicy({...loadConfig(["--root",root,"--access-profile","full","--write","workspace"]),artifactExportEnabled:true,activityDir:path.join(root,"dist/private-state")},{blockedGlobs:["dist/blocked/**"],limits:{maxExportBytes:4}});
 const fullGuard=new PathGuard(full);
 await fs.mkdir(path.join(root,"dist/private-state"),{recursive:true});
 await fs.mkdir(path.join(root,"dist/blocked"));
 for(const dir of ["dist","dist/private-state","dist/blocked"]){
   for(const name of ["good.zip","sample.docx","export.bin"]) await fs.copyFile(path.join(root,name),path.join(root,dir,name));
 }
 assert.equal((await inspectArchive(full,fullGuard,ws,"dist/good.zip")).entries.length,2);
 assert.match((await readDocument(full,fullGuard,ws,{path:"dist/sample.docx"})).text,/Hello DOCX/);
 assert.equal((await exportWorkspaceFile(full,fullGuard,ws,{path:"dist/export.bin"})).bytes,4);
 await fs.writeFile(path.join(root,"dist/oversize.bin"),Buffer.alloc(5));
 await assert.rejects(()=>exportWorkspaceFile(full,fullGuard,ws,{path:"dist/oversize.bin"}),/size limit/i);
 assert.equal((await extractArchive(full,fullGuard,ws,{archivePath:"dist/good.zip",destination:"dist/extracted"})).entries,2);
 for(const dir of ["dist/private-state","dist/blocked"]){
   await assert.rejects(()=>inspectArchive(full,fullGuard,ws,dir+"/good.zip"),/blocked|protected/i);
   await assert.rejects(()=>readDocument(full,fullGuard,ws,{path:dir+"/sample.docx"}),/blocked|protected/i);
   await assert.rejects(()=>exportWorkspaceFile(full,fullGuard,ws,{path:dir+"/export.bin"}),/blocked|protected/i);
   await assert.rejects(()=>extractArchive(full,fullGuard,ws,{archivePath:"dist/good.zip",destination:dir+"/new"}),/blocked|protected/i);
 }
 await fs.writeFile(path.join(root,"protected-entry.zip"),zip([{name:".env",data:"synthetic fixture"}]));
 await assert.rejects(()=>extractArchive(full,fullGuard,ws,{archivePath:"protected-entry.zip",destination:"dist/protected-entry"}),/blocked|protected/i);
 assert.equal(await fs.stat(path.join(root,"dist/protected-entry")).catch(()=>null),null);
 console.log("artifact io smoke passed");} finally {await removeScratch(scratch);}
