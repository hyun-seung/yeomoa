#!/bin/sh
set -eu
# Explicit candidate ownership is checked before any stop, dump, or restore.
exec python3 - "$@" <<'PY'
import argparse,fcntl,hashlib,json,os,pathlib,re,shutil,subprocess,tempfile,time
p=argparse.ArgumentParser();p.add_argument('mode',choices=['backup','restore']);p.add_argument('--project',required=True);p.add_argument('--env-file',required=True);p.add_argument('--directory',required=True);p.add_argument('--compose',default='compose.yaml');a=p.parse_args()
if not re.fullmatch(r'yeomoa-spring-[A-Za-z0-9_-]{3,80}',a.project):p.error('Explicit unique candidate project required')
def safe_path(value):
    raw=pathlib.Path(value).expanduser().absolute()
    if any(part.is_symlink() for part in [raw,*raw.parents]):raise SystemExit('Symlink paths refused')
    return raw.resolve()
env=safe_path(a.env_file);destination=safe_path(a.directory)
if env.stat().st_mode&0o077:raise SystemExit('Owner-only environment file required')
base=['docker','compose','-p',a.project,'--env-file',str(env),'-f',a.compose]
def run(args,**kwargs):return subprocess.run(args,check=True,**kwargs)
def capture(args):return subprocess.check_output(args,text=True).strip()
def compose(*args):return capture(base+list(args))
def private(path,data):
    with os.fdopen(os.open(path,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
def force(directory):
    fd=os.open(directory,os.O_RDONLY)
    try:os.fsync(fd)
    finally:os.close(fd)
def sha(path):
    h=hashlib.sha256()
    with open(path,'rb') as f:
        for chunk in iter(lambda:f.read(65536),b''):h.update(chunk)
    return h.hexdigest()
def query(sql):return compose('exec','-T','db','psql','-U','yeomoa','-d','yeomoa','-At','-c',sql)
def container(service):
    ident=compose('ps','-aq',service)
    if not ident or '\n' in ident:raise SystemExit('Exactly one owned container required')
    owner=capture(['docker','inspect','--format','{{index .Config.Labels "com.docker.compose.project"}}',ident])
    if owner!=a.project:raise SystemExit('Container ownership mismatch')
    return ident
def object_manifest(root):
    result=[]
    for f in sorted(root.iterdir()):
        if f.is_symlink() or not f.is_file() or not re.fullmatch('[0-9a-f]{64}',f.name):raise SystemExit('Unsafe original object')
        os.chmod(f,0o600)
        with open(f,'rb') as original:os.fsync(original.fileno())
        result.append({'key':f.name,'size':f.stat().st_size,'sha256':sha(f)})
    return result
tables=['users','sessions','trips','memberships','tasks','invitations','idempotency','reservations','attachments','storage_usage','file_garbage','import_runs']
def counts():
    # Compare the archive's original schema before Flyway adds later tables.
    present=tables+[table for table in ['places','itinerary_versions','itinerary_entries','trip_history','atlas_marks','expense_versions','expenses','expense_shares','settlements','place_votes','trip_budgets','personal_task_templates'] if query("SELECT to_regclass('public."+table+"') IS NOT NULL")=='t']
    return {table:int(query('SELECT count(*) FROM '+table)) for table in present}
db=container('db');app=container('app')
deadline=time.monotonic()+30
while True:
    probe=subprocess.run(base+['exec','-T','db','psql','-U','yeomoa','-d','yeomoa','-At','-c','SELECT 1'],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL)
    if probe.returncode==0 and probe.stdout.strip()==b'1':break
    if time.monotonic()>=deadline:raise SystemExit('Owned PostgreSQL database did not become ready')
    time.sleep(.2)
if a.mode=='backup':
    if destination.exists():raise SystemExit('Fresh private backup directory required')
    needed=int(query("SELECT pg_database_size(current_database())+coalesce((SELECT sum(size) FROM attachments WHERE state='ready'),0)"))
    if shutil.disk_usage(destination.parent).free<15*1024**3+needed*2:raise SystemExit('Insufficient coordinated backup headroom')
    destination.mkdir(mode=0o700);was_running=capture(['docker','inspect','--format','{{.State.Running}}',app])=='true'
    try:
        if was_running:run(base+['stop','-t','75','app'],stdout=subprocess.DEVNULL)
        run(['docker','cp',app+':/data/owner',str(destination/'owner')],stdout=subprocess.DEVNULL)
        if (destination/'owner').read_text()!=a.project:raise SystemExit('Storage marker mismatch')
        original_volume=capture(['docker','inspect','--format','{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}',app])
        if not original_volume or capture(['docker','ps','-q','--filter','volume='+original_volume]):raise SystemExit('Storage still has a live namespace owner')
        with os.fdopen(os.open(destination/'database.dump',os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600),'wb') as dump:run(base+['exec','-T','db','pg_dump','-U','yeomoa','-d','yeomoa','-Fc'],stdout=dump);dump.flush();os.fsync(dump.fileno())
        run(['docker','cp',app+':/data/objects',str(destination/'objects')],stdout=subprocess.DEVNULL);os.chmod(destination/'objects',0o700)
        objects=object_manifest(destination/'objects');saved_counts=counts()
        ready=json.loads(query("SELECT coalesce(json_agg(x),'[]') FROM (SELECT storage_key,size,sha256 FROM attachments WHERE state='ready' ORDER BY storage_key) x"))
        by_key={o['key']:o for o in objects}
        for row in ready:
            f=by_key.get(row['storage_key'])
            if not f or (f['size'],f['sha256'])!=(row['size'],row['sha256']):raise SystemExit('Ready object backup mismatch')
        manifest={'version':1,'sourceProject':a.project,'counts':saved_counts,'ready':ready,'objects':objects,'databaseSha256':sha(destination/'database.dump'),'schema':query('SELECT version FROM flyway_schema_history WHERE success ORDER BY installed_rank'),'image':capture(['docker','inspect','--format','{{.Image}}',app]),'sessionPolicy':'preserve candidate sessions; imported legacy sessions require re-login'}
        private(destination/'manifest.json',json.dumps(manifest,separators=(',',':')).encode());os.chmod(destination/'owner',0o600);force(destination/'objects');force(destination);private(destination/'complete',b'complete\n');force(destination)
        print(json.dumps({'complete':True,'counts':saved_counts,'objects':len(objects)}))
    finally:
        if was_running:run(base+['start','app'],stdout=subprocess.DEVNULL)
else:
    if not (destination/'complete').is_file() or destination.is_symlink():raise SystemExit('Complete private backup required')
    manifest=json.loads((destination/'manifest.json').read_text())
    if sha(destination/'database.dump')!=manifest['databaseSha256'] or object_manifest(destination/'objects')!=manifest['objects']:raise SystemExit('Backup verification failed')
    if capture(['docker','inspect','--format','{{.State.Running}}',app])=='true':raise SystemExit('Fresh restore app must be stopped')
    if int(query("SELECT count(*) FROM information_schema.tables WHERE table_schema='public'"))!=0:raise SystemExit('Restore requires empty database; no reset or merge')
    with tempfile.TemporaryDirectory(prefix='yeomoa-spring-restore-') as tmp:
        target=pathlib.Path(tmp)
        run(['docker','cp',app+':/data/.',str(target)],stdout=subprocess.DEVNULL)
        entries=list(target.iterdir())
        if entries:raise SystemExit('Restore requires empty originals volume')
        (target/'objects').mkdir(mode=0o700);(target/'stages').mkdir(mode=0o700);(target/'owner').write_text(a.project);os.chmod(target/'owner',0o600)
        for f in destination.joinpath('objects').iterdir():shutil.copyfile(f,target/'objects'/f.name);os.chmod(target/'objects'/f.name,0o600)
        # The image's uid10001 owns this newly created dedicated volume. Initialization is limited to it.
        run(['docker','cp',str(target)+'/.',app+':/data'],stdout=subprocess.DEVNULL)
        image=capture(['docker','inspect','--format','{{.Config.Image}}',app]);volume=capture(['docker','inspect','--format','{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}',app])
        run(['docker','run','--rm','--network','none','--user','0','--entrypoint','sh','-v',volume+':/data',image,'-c','chown -R 10001:10001 /data && chmod 700 /data /data/objects /data/stages && for object in /data/objects/*; do test ! -f "$object" || sync "$object" || exit 1; done && sync /data/owner /data/objects /data/stages /data'],stdout=subprocess.DEVNULL)
    with open(destination/'database.dump','rb') as dump:run(base+['exec','-T','db','pg_restore','-U','yeomoa','-d','yeomoa','--exit-on-error'],stdin=dump,stdout=subprocess.DEVNULL)
    actual=counts()
    if actual!=manifest['counts']:raise SystemExit('Restored database count mismatch')
    run(base+['start','app'],stdout=subprocess.DEVNULL)
    print(json.dumps({'restored':True,'counts':actual,'startupAudit':'must pass before HTTP; run saved synthetic login/replay/content verification'}))
PY
