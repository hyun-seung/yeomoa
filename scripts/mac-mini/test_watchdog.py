"""Synthetic launch-agent checks. Run with python3 -B -m unittest discover -s scripts/mac-mini."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

import maintenance as mt
import watchdog as wd


class WatchdogTest(unittest.TestCase):
    def test_heartbeat_expiry_and_malformed_remote(self):
        payload = dict(time=1000, checks=dict.fromkeys(wd.SERVER, True))
        self.assertEqual(wd.heartbeat(json.dumps(payload), 1900), payload['checks'])
        for now in (939, 1901):
            with self.assertRaises(ValueError):
                wd.heartbeat(json.dumps(payload), now)
        payload['checks']['db'] = 'OK'
        with self.assertRaises(ValueError):
            wd.heartbeat(json.dumps(payload), 1000)

    def test_debounce_and_recovery_after_connection_loss(self):
        state = {}
        for index, (ok, expected) in enumerate([
            (False, []), (True, []), (False, []), (False, ['down']),
            (False, []), (None, []), (True, ['recovered']), (True, []),
        ]):
            state, events = wd.transition(state, {'db': ok}, index)
            self.assertEqual([e['status'] for e in events], expected)
        self.assertEqual(len(state['history']), 2)
        self.assertEqual(state['active'], [])

    def test_lost_ssh_does_not_report_db_failure(self):
        with patch.object(wd, 'run', side_effect=[b'Yeomoa', subprocess.TimeoutExpired('ssh', 7)]):
            state = wd.observer(dict(project='test', site='https://example.invalid/', host='local'))
        self.assertTrue(state['site'])
        self.assertFalse(state['heartbeat'])
        self.assertTrue(all(state[key] is None for key in wd.SERVER))

    def test_separate_db_application_and_volume_threshold(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(wd, 'ROOT', Path(tmp)), \
                patch.object(wd, 'app', return_value=False), \
                patch.object(wd, 'run', side_effect=[b'1', b'true', b'disk 100 0 20971519 0% /']):
            state = wd.server('synthetic')
        self.assertTrue(state['db'] and state['gateway'])
        self.assertFalse(state['app'] or state['volume_space'] or state['maintenance'])

    def test_local_state_is_private_and_bounded(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(wd, 'ROOT', Path(tmp)):
            state = {}
            for i in range(240):
                state, _ = wd.transition(state, {'db': i % 3 == 0}, i)
            wd.write(state)
            state_file = Path(tmp) / 'watchdog.json'
            self.assertEqual(0o600, state_file.stat().st_mode & 0o777)
            self.assertEqual(len(json.loads(state_file.read_bytes())['history']), 64)

    def test_notification_retry_and_recovery_across_runs(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(wd, 'ROOT', Path(tmp)), \
                patch.object(wd, 'observer') as check, patch.object(wd, 'notify') as notify:
            config = dict(role='observer', project='yeomoa-spring-test', host='test',
                          site='https://example.invalid/')
            (wd.ROOT / 'watchdog-config.json').write_text(json.dumps(config))
            check.return_value = {'site': False}
            notify.side_effect = [OSError('unavailable'), True, True]
            wd.main()
            notify.assert_not_called()
            wd.main()
            state_file = wd.ROOT / 'watchdog.json'
            self.assertEqual(json.loads(state_file.read_bytes())['pending'][0]['status'], 'down')
            wd.main()
            self.assertNotIn('pending', json.loads(state_file.read_bytes()))
            wd.main()
            self.assertEqual(notify.call_count, 2)
            check.return_value = {'site': True}
            wd.main()
            self.assertEqual(notify.call_args.args[0][0]['status'], 'recovered')
            self.assertEqual(json.loads(state_file.read_bytes())['active'], [])

    def test_disabled_backup_still_checks_restart_without_daily_writes(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(mt, 'ROOT', Path(tmp)), \
                patch.object(mt, 'DAILY', Path(tmp) / 'daily'), patch.object(mt, 'wait_for') as wait, \
                patch.object(mt, 'run') as run, patch.object(mt.sp, 'run') as backup:
            (mt.ROOT / 'owner').write_text('test')
            config = dict(project=mt.PROJECT, owner='test', dailyBackup=False, checks={},
                          images=dict(app='app', db='db'))
            (mt.ROOT / 'maintenance-config.json').write_text(json.dumps(config))
            def inspect(name):
                labels = {'com.docker.compose.project': mt.PROJECT, 'com.docker.compose.service': name}
                return json.dumps([dict(Config=dict(Labels=labels), Image=name,
                                       HostConfig=dict(RestartPolicy=dict(Name='unless-stopped')),
                                       State=dict(Running=True))]).encode()
            run.side_effect = [b'db', inspect('db'), b'app', inspect('app')]
            mt.maintain()
            wait.assert_called_with(mt.ready, 150)
            self.assertFalse(mt.DAILY.exists())
            self.assertEqual(json.loads((mt.ROOT / 'maintenance.json').read_text())['phase'], 'ready-no-backup')
            backup.assert_not_called()
