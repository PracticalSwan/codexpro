import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../dist/config.js';
import { PathGuard } from '../dist/guard.js';
import { viewWorkspaceImage } from '../dist/imageOps.js';
const tempRoot=await fs.mkdtemp(path.join(os.tmpdir(),'codexpro-image-'));
const root=realpathSync.native(tempRoot); // Match the canonical root registered by WorkspaceManager.
try{
  const onePixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQaLoDAAJcAYcx120PAAAAAElFTkSuQmCC','base64');
  await fs.writeFile(path.join(root,'screenshot.png'),Buffer.concat([onePixel,Buffer.alloc(2_500_000)]));
  const config={...loadConfig(['--root',root,'--allow-root',root]),maxReadBytes:1_000_000};
  const ws={id:'ws_image',root,openedAt:new Date().toISOString()};
  const guard=new PathGuard(config);
  await assert.rejects(()=>viewWorkspaceImage(config,guard,ws,'screenshot.png'),/max_bytes|Image is too large/i);
  await assert.rejects(()=>viewWorkspaceImage({...config,maxReadBytes:5_000_000},guard,ws,'screenshot.png'),/max_bytes|Image is too large/i, 'default remains 2 MB even when read limit is higher');
  const result=await viewWorkspaceImage(config,guard,ws,'screenshot.png',3_000_000);
  assert.equal(result.mimeType,'image/png');
  assert.equal(result.width,1);assert.equal(result.height,1);
  assert(result.bytes>2_000_000);
  assert.equal(Buffer.from(result.data,'base64').byteLength,result.bytes);
  assert.match(result.sha256,/^[a-f0-9]{64}$/);
  for (const [format, encoded] of [
    ['png', 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQaLoDAAJcAYcx120PAAAAAElFTkSuQmCC'],
    ['jpeg', '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwChRRRX2p8if//Z'],
    ['gif', 'R0lGODdhAQABAIEAACiC3AAAAAAAAAAAACwAAAAAAQABAAAIBAABBAQAOw=='],
    ['webp', 'UklGRjoAAABXRUJQVlA4IC4AAAAQAgCdASoBAAEAAUAmJaACdLoB+AH4AAPIAP7ni//6s+mhF/ev/+jBv8ovljAA'],
  ]) {
    const name = 'test image é.' + format;
    const bytes = Buffer.from(encoded,'base64');
    await fs.writeFile(path.join(root,name),bytes);
    const image = await viewWorkspaceImage(config,guard,ws,name);
    assert.equal(image.mimeType,'image/'+format);
    assert.deepEqual(Buffer.from(image.data,'base64'),bytes);
    await fs.writeFile(path.join(root,name),bytes.subarray(0,Math.max(16,bytes.length-12)));
    await assert.rejects(()=>viewWorkspaceImage(config,guard,ws,name),/Incomplete|malformed|Unsupported/);
  }
  await assert.rejects(()=>viewWorkspaceImage(config,guard,ws,'missing.png'),/not found/i);
  await fs.mkdir(path.join(root,'.git'));
  await fs.writeFile(path.join(root,'.git','blocked.png'),onePixel);
  await assert.rejects(()=>viewWorkspaceImage(config,guard,ws,'.git/blocked.png'),/blocked/i);
  console.log('image delivery formats, limits, malformed and denied-path smoke passed');
}finally{await fs.rm(tempRoot,{recursive:true,force:true})}
