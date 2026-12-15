// Legacy export implementation follows independent migration design review.
import {DatabaseSync} from 'node:sqlite';
import {openSync,closeSync,writeSync,fsyncSync,mkdirSync,chmodSync,statSync,lstatSync,existsSync,readFileSync,statfsSync} from 'node:fs';
import {resolve,dirname,join} from 'node:path';
import {createHash} from 'node:crypto';

const args=process.argv.slice(2);
const value=key=>{const i=args.indexOf(key);return i<0?null:args[i+1];};
const source=value('--source'),output=value('--output');
if(!source || !output || args.length!==4) throw new Error('Explicit --source and --output required');
const dbPath=resolve(source),root=resolve(output);
if(root===dirname(dbPath) || existsSync(root) || lstatSync(dbPath).isSymbolicLink())throw new Error('Fresh private output and regular source required');
if(existsSync(dbPath+'-wal') && !existsSync(dbPath+'-shm'))throw new Error('Read-only WAL snapshot needs existing SHM; prepare a consistent private snapshot');
const before=new Map(['','-wal','-shm'].filter(s=>existsSync(dbPath+s)).map(s=>[s,{size:statSync(dbPath+s).size,mtime:statSync(dbPath+s).mtimeMs}]));
if(statfsSync(dirname(root)).bavail*statfsSync(dirname(root)).bsize < 15*1024**3+statSync(dbPath).size*2)throw new Error('Insufficient export headroom');
mkdirSync(root,{mode:0o700});mkdirSync(join(root,'files'),{mode:0o700});
const writePrivate=(path,data)=>{const fd=openSync(path,'wx',0o600);try{writeSync(fd,data);fsyncSync(fd);}finally{closeSync(fd);}};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const db=new DatabaseSync(dbPath,{readOnly:true});
const deadline=Date.now()+60_000;
try {
  db.exec('PRAGMA query_only=ON; BEGIN');
  const schema=db.prepare('PRAGMA user_version').get().user_version;
  if(schema!==2)throw new Error('Unsupported legacy schema');
  const data={},counts={};
  for(const table of ['users','trips','memberships','tasks','invitations','idempotency','reservations']) {
    if(Date.now()>deadline)throw new Error('Export deadline');
    data[table]=db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();counts[table]=data[table].length;
  }
  counts.sessions=db.prepare('SELECT count(*) n FROM sessions').get().n;
  data.attachments=db.prepare('SELECT id,reservationId,name,mime,size,version,createdAt,deleted FROM attachments ORDER BY rowid').all();
  counts.attachments=data.attachments.length;counts.ready=data.attachments.filter(a=>!a.deleted).length;counts.deletedAttachments=counts.attachments-counts.ready;
  const files=[];
  for(const a of data.attachments.filter(a=>!a.deleted)) {
    const item=sha(Buffer.from('legacy-item:'+a.id)),relative=`files/${item}`,fd=openSync(join(root,relative),'wx',0o600),hash=createHash('sha256');let size=0;
    try {
      while(size<a.size) {
        if(Date.now()>deadline)throw new Error('Export deadline');
        const chunk=db.prepare('SELECT substr(bytes,?,?) bytes FROM attachments WHERE id=? AND deleted=0').get(size+1,Math.min(65536,a.size-size),a.id).bytes;
        if(!chunk?.length)throw new Error('Incomplete legacy original');writeSync(fd,chunk);hash.update(chunk);size+=chunk.length;
      }
      fsyncSync(fd);
    } finally {closeSync(fd);}
    files.push({id:a.id,path:relative,key:item,size,sha256:hash.digest('hex')});
  }
  db.exec('COMMIT');
  const dataBytes=Buffer.from(JSON.stringify(data));writePrivate(join(root,'data.json'),dataBytes);
  const manifest={version:1,legacySchema:schema,sessionPolicy:'invalidate-on-import',sessionsInvalidated:counts.sessions,counts,dataSha256:sha(dataBytes),files:files.sort((a,b)=>a.id.localeCompare(b.id,'en'))};
  for(const [suffix,s] of before) {
    const after=statSync(dbPath+suffix);if(after.size!==s.size || after.mtimeMs!==s.mtime)throw new Error('Source changed during export; use verified read-only snapshot');
  }
  manifest.digest=sha(Buffer.from(JSON.stringify(manifest)));writePrivate(join(root,'manifest.json'),Buffer.from(JSON.stringify(manifest)));
  const dir=openSync(root,'r');try{fsyncSync(dir);}finally{closeSync(dir);}
  console.log(JSON.stringify({complete:true,counts,sessionPolicy:manifest.sessionPolicy}));
} finally {db.close();}
