import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, readdirSync, existsSync} from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('패키징한 화면 자산이 Docker·Spring·비공개 게이트웨이에서 빠지지 않는다', () => {
  const pom = read('backend/pom.xml');
  const publicResource = [...pom.matchAll(/<resource>([\s\S]*?)<\/resource>/g)]
    .map(match => match[1]).find(resource => resource.includes('<targetPath>static</targetPath>'));
  assert.ok(publicResource, 'Maven static resource declaration');
  const files = [...publicResource.matchAll(/<include>([^<]+)<\/include>/g)].map(match => match[1]);
  assert.ok(files.length > 0);
  // Pages and the worker must remain discoverable even when omitted from Maven.
  const pages = readdirSync(new URL('../public/', import.meta.url)).filter(name => name.endsWith('.html'));
  const workerShell = read('public/sw.js').match(/const SHELL\s*=\s*\[([^\]]+)\]/);
  assert.ok(workerShell, 'Service worker reader shell');
  const cachedFiles = [...workerShell[1].matchAll(/['"]\/([^'"]+)['"]/g)].map(match => match[1]);
  for (const required of [...pages, 'sw.js', ...cachedFiles]) {
    assert.ok(files.includes(required), required + ' missing Maven packaging');
  }
  const dockerSources = new Set(read('Dockerfile').split('\n')
    .filter(line => line.startsWith('COPY ')).flatMap(line => line.split(/\s+/).slice(1, -1)));
  const routes = read('backend/src/main/java/dev/yeomoa/StaticAssets.java');
  const gateway = read('scripts/mac-mini/gateway.conf.in');
  const allowlist = gateway.match(/location ~ (\^\/\([^\n]+) \{/);
  assert.ok(allowlist, 'Nginx static allowlist');
  const allowed = new RegExp(allowlist[1]);

  for (const file of files) {
    assert.ok(existsSync(new URL('../public/' + file, import.meta.url)), file + ' missing source');
    assert.ok(dockerSources.has('public/' + file), file + ' missing Docker COPY');
    assert.ok(routes.includes('"/' + file + '"'), file + ' missing Spring route');
    assert.ok(allowed.test('/' + file), file + ' blocked by gateway');
  }
  for (const file of files.filter(name => name.endsWith('.html'))) {
    const html = read('public/' + file);
    const references = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(match => match[1]);
    for (const reference of references) {
      if (/^(?:https?:|data:|#)/.test(reference)) continue;
      const path = reference.replace(/^\//, '').split(/[?#]/)[0];
      if (path === 'assets/brand/yeomoa-icon.png') {
        assert.ok(dockerSources.has(path));
        assert.ok(allowed.test('/' + path));
        continue;
      }
      if (path) assert.ok(files.includes(path), file + ' references unpackaged ' + path);
    }
  }
});
