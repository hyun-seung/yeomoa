#!/usr/bin/python3
"""Read-only Yeomoa checks for the server and a second Mac. No user data in state."""
import datetime as dt
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import subprocess as sp
import tempfile
import time
import urllib.request

ROOT = Path(__file__).resolve().parent
LABELS = {
    'app': '앱 응답', 'db': '데이터베이스', 'gateway': '게이트웨이',
    'host_space': '맥 미니 저장 공간', 'volume_space': 'Docker 저장 공간',
    'maintenance': '자동 재시작 설정', 'site': '비공개 사이트 접속',
    'heartbeat': '맥 미니 점검 기록',
}
SERVER = tuple(LABELS)[:6]
MIN_FREE = 20 * 1024 ** 3
INTERVAL = 300


def run(*args, timeout=10):
    return sp.check_output(args, stderr=sp.DEVNULL, stdin=sp.DEVNULL, timeout=timeout)


def probe(check):
    try:
        return bool(check())
    except (OSError, ValueError, TypeError, KeyError, IndexError, sp.SubprocessError):
        return False


def app():
    with urllib.request.urlopen('http://127.0.0.1:4181/', timeout=4) as response:
        return response.status == 200 and b'Yeomoa' in response.read(65536)


def server(project):
    def db(*args):
        return run('docker', 'exec', project + '-db-1', *args).strip()

    def maintenance():
        config = json.loads((ROOT / 'maintenance-config.json').read_bytes())
        if config['project'] != project:
            return False
        import hashlib
        for name, sha in config['checks'].items():
            if Path(name).name != name or hashlib.sha256((ROOT / name).read_bytes()).hexdigest() != sha:
                return False
        for name in ('app', 'db'):
            values = run('docker', 'inspect', '--format', '{{.Image}} {{.HostConfig.RestartPolicy.Name}}',
                         project + '-' + name + '-1').decode().split()
            if values != [config['images'][name], 'unless-stopped']:
                return False
        job = run('launchctl', 'print', 'gui/%s/dev.yeomoa.maintenance' % os.getuid())
        return not re.search(rb'last exit code = (?!0\b)\S+', job)

    return {
        'app': probe(app),
        'db': probe(lambda: db('psql', '-XAt', '-U', 'yeomoa', '-d', 'yeomoa', '-c', 'SELECT 1') == b'1'),
        'gateway': probe(lambda: run('docker', 'inspect', '--format', '{{.State.Running}}',
                                     project + '-https').strip() == b'true'),
        'host_space': probe(lambda: shutil.disk_usage(ROOT).free >= MIN_FREE),
        'volume_space': probe(lambda: int(db('df', '-Pk', '/var/lib/postgresql')
                                          .splitlines()[-1].split()[3]) * 1024 >= MIN_FREE),
        'maintenance': probe(maintenance),
    }


def heartbeat(payload, now):
    state = json.loads(payload)
    if not -60 <= now - state['time'] <= 3 * INTERVAL:
        raise ValueError('heartbeat expired')
    values = state['checks']
    if set(values) != set(SERVER) or any(type(v) is not bool for v in values.values()):
        raise ValueError('invalid checks')
    return values


def observer(config):
    site = probe(lambda: b'Yeomoa' in run('/usr/bin/curl', '-qfsS', '--max-time', '8',
                                          config['site'])[:65536])
    project = config['project']
    try:
        payload = run('/usr/bin/ssh', '-T', '-oBatchMode=yes', '-oStrictHostKeyChecking=yes',
                      '-oConnectTimeout=7', '-oClearAllForwardings=yes', config['host'],
                      'cat "$HOME/Library/Application Support/Yeomoa/live/%s/watchdog.json"' % project,
                      timeout=15)
        checks = heartbeat(payload, int(time.time()))
        return dict(checks, site=site, heartbeat=True)
    except (OSError, ValueError, TypeError, KeyError, sp.SubprocessError):
        # A broken tunnel does not prove the database is down or recovered.
        return dict.fromkeys(SERVER, None) | {'site': site, 'heartbeat': False}


def transition(previous, checks, now):
    failures, active, events = {}, set(previous.get('active', [])), []
    for key, ok in checks.items():
        count = previous.get('failures', {}).get(key, 0)
        if ok is None:
            failures[key] = count
            continue
        failures[key] = 0 if ok else min(2, count + 1)
        if ok and key in active:
            active.remove(key)
            events.append({'check': key, 'time': now, 'status': 'recovered'})
        elif failures[key] >= 2 and key not in active:
            active.add(key)
            events.append({'check': key, 'time': now, 'status': 'down'})
    return {'time': now, 'checkedAt': dt.datetime.fromtimestamp(now).astimezone().isoformat(),
            'checks': checks, 'active': sorted(active), 'failures': failures,
            'history': (previous.get('history', []) + events)[-64:]}, events


def notify(events):
    lines = []
    for status, prefix in [('down', '장애'), ('recovered', '복구')]:
        names = [LABELS[e['check']] for e in events if e['status'] == status]
        if names:
            lines.append(prefix + ' · ' + ', '.join(names))
    text = ' / '.join(lines)
    run('/usr/bin/osascript', '-e', 'display notification "' + text + '" with title "Yeomoa"')
    return True


def write(state):
    with tempfile.NamedTemporaryFile(dir=ROOT, delete=False) as temp:
        temp.write(json.dumps(state, indent=2).encode())
    os.replace(temp.name, ROOT / 'watchdog.json')


def main():
    os.umask(0o077)
    os.environ['PATH'] = '/Applications/Docker.app/Contents/Resources/bin:/usr/bin:/bin:/usr/sbin:/sbin'
    config = json.loads((ROOT / 'watchdog-config.json').read_bytes())
    if not re.fullmatch(r'yeomoa-spring-[a-zA-Z0-9_-]+', config['project']):
        raise ValueError('project')
    with (ROOT / 'watchdog.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            previous = json.loads((ROOT / 'watchdog.json').read_bytes())
        except (FileNotFoundError, ValueError):
            previous = {}
        if config['role'] == 'server' and ROOT.name == config['project']:
            checks = server(config['project'])
        elif (config['role'] == 'observer' and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9.-]*', config['host'])
              and re.fullmatch(r'https://[A-Za-z0-9.-]+(?::[0-9]+)?/', config['site'])):
            checks = observer(config)
        else:
            raise ValueError('watchdog configuration')
        state, events = transition(previous, checks, int(time.time()))
        pending = previous.get('pending', []) + events
        if pending and not probe(lambda: notify(pending)):
            state['pending'] = pending[-16:]
        write(state)


if __name__ == '__main__':
    main()
