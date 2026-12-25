#!/usr/bin/python3
"""Mac mini launchd job. Install alongside the verified live compose and backup.sh."""
import datetime as dt
import fcntl
import hashlib
import json
import os
from pathlib import Path
import subprocess as sp
import time
import urllib.request

ROOT = Path(__file__).resolve().parent
PROJECT = ROOT.name
DAILY = ROOT / 'daily'
os.umask(0o077)
os.environ['PATH'] = '/Applications/Docker.app/Contents/Resources/bin:/usr/bin:/bin:/usr/sbin:/sbin'
os.environ['TZ'] = 'Asia/Seoul'
time.tzset()


def require(ok, reason):
    if not ok:
        raise RuntimeError(reason)


def run(*args, **kwargs):
    return sp.check_output(args, stderr=sp.DEVNULL, timeout=kwargs.pop('timeout', 30), **kwargs)


def digest(path):
    h = hashlib.sha256()
    with path.open('rb') as f:
        for block in iter(lambda: f.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def write_status(phase):
    temp = ROOT / 'maintenance.tmp'
    temp.write_text(json.dumps(dict(phase=phase, time=dt.datetime.now().isoformat(timespec='seconds'))))
    temp.replace(ROOT / 'maintenance.json')


def wait_for(probe, seconds):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        try:
            if probe():
                return
        except (OSError, sp.SubprocessError):
            pass
        time.sleep(2)
    raise RuntimeError('readiness timeout')


def ready():
    with urllib.request.urlopen('http://127.0.0.1:4181/', timeout=3) as response:
        return response.status == 200 and b'Yeomoa' in response.read(65536)


def check_archive(directory):
    require((directory / 'complete').read_bytes() == b'complete\n', 'incomplete')
    manifest = json.loads((directory / 'manifest.json').read_text())
    dump = directory / 'database.dump'
    require(manifest['sourceProject'] == PROJECT and digest(dump) == manifest['databaseSha256'], 'dump')
    with dump.open('rb') as source:
        listing = run(*compose, 'exec', '-T', 'db', 'pg_restore', '--list', stdin=source, timeout=300)
    require(b'TABLE DATA public attachments ' in listing and b'TABLE DATA public users ' in listing, 'archive')
    for table in ('places', 'itinerary_versions', 'itinerary_entries', 'trip_history','atlas_marks','expense_versions','expenses','expense_shares','settlements','place_votes','trip_budgets','personal_task_templates'):
        if table in manifest['counts']:
            require(('TABLE DATA public ' + table + ' ').encode() in listing, table + ' archive')
    for item in manifest['objects']:
        require(digest(directory / 'objects' / item['key']) == item['sha256'], 'object')


compose = ['docker', 'compose', '-p', PROJECT, '--env-file', str(ROOT / 'compose.env'),
           '-f', str(ROOT / 'compose.yaml'), '-f', str(ROOT / 'restart.yaml')]


def maintain():
    config = json.loads((ROOT / 'maintenance-config.json').read_text())
    require(PROJECT == config['project'] and (ROOT / 'owner').read_text() == config['owner'], 'ownership')
    for name, value in config['checks'].items():
        require(digest(ROOT / name) == value, 'file mismatch')
    write_status('docker-start')
    def docker_ready():
        return run('docker', 'info', '--format', '{{.ServerVersion}}', timeout=8).strip()
    try:
        wait_for(docker_ready, 3)
    except RuntimeError:
        run('/usr/bin/open', '-gj', '-a', 'Docker')
        wait_for(docker_ready, 240)
    write_status('service-start')
    for service in ('db', 'app'):
        ident = run(*compose, 'ps', '-aq', service).decode().strip()
        obj = json.loads(run('docker', 'inspect', ident))[0]
        labels = obj['Config']['Labels']
        require(labels['com.docker.compose.project'] == PROJECT and
                labels['com.docker.compose.service'] == service and
                obj['Image'] == config['images'][service], 'unexpected service')
        if obj['HostConfig']['RestartPolicy']['Name'] != 'unless-stopped':
            run('docker', 'update', '--restart', 'unless-stopped', ident)
        if not obj['State']['Running']:
            run(*compose, 'start', service, timeout=150)
    wait_for(ready, 150)
    # Older installations keep their existing schedule until explicitly disabled.
    enabled = config.get('dailyBackup', True)
    require(type(enabled) is bool, 'dailyBackup must be a boolean')
    if not enabled:
        write_status('ready-no-backup')
        return
    day = (dt.datetime.now() - dt.timedelta(hours=4)).date().isoformat()
    DAILY.mkdir(mode=0o700, exist_ok=True)
    require(not DAILY.is_symlink() and not DAILY.stat().st_mode & 0o077, 'unsafe directory')
    receipt = DAILY / (day + '.json')
    if receipt.exists():
        saved = DAILY / json.loads(receipt.read_text())['snapshot']
        if (saved / 'complete').is_file():
            write_status('ready')
            return
    target = DAILY / dt.datetime.now().strftime('%Y%m%dT%H%M%S-%f')
    write_status('backup')
    try:
        sp.run(['/bin/sh', str(ROOT / 'backup.sh'), 'backup', '--project', PROJECT,
                '--env-file', str(ROOT / 'compose.env'), '--directory', str(target),
                '--compose', str(ROOT / 'compose.yaml')], check=True,
               stdout=sp.DEVNULL, stderr=sp.DEVNULL)
    finally:
        wait_for(ready, 150)
    write_status('verify')
    check_archive(target)
    temp = DAILY / 'receipt.tmp'
    temp.write_text(json.dumps(dict(snapshot=target.name, verified=True)))
    temp.replace(receipt)
    write_status('verified')


if __name__ == '__main__':
    with (ROOT / 'maintenance.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        maintain()
