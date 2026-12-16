import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, copyFile, readFile, readdir, rm} from 'node:fs/promises';
import {join, dirname, resolve} from 'node:path';
import {execFileSync} from 'node:child_process';

// The actual installer writes to a throwaway HOME; do not manage the running
// user's real units. Internal spaces are valid in the literal directory path.
test('scheduler installer emits an unquoted absolute WorkingDirectory and safely upgrades old units', async t => {
  const temp=await mkdtemp(resolve('.scheduler-install-'));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const home=join(temp,'home'), root=join(temp,'repo with spaces'), bin=join(temp,'bin');
  await Promise.all([mkdir(home),mkdir(bin),mkdir(join(root,'scripts'),{recursive:true}),mkdir(join(root,'node_modules/.bin'),{recursive:true})]);
  const script=join(root,'scripts/install-scheduler-service.sh');
  await copyFile(resolve('scripts/install-scheduler-service.sh'),script);
  await Promise.all([
    writeFile(join(root,'account.json'),'{}'),
    writeFile(join(root,'.account.env'),''),
    writeFile(join(root,'node_modules/.bin/tsx'),'#!/bin/sh\nexit 0\n',{mode:0o700}),
    writeFile(join(bin,'opencode'),'#!/bin/sh\nexit 0\n',{mode:0o700}),
    writeFile(join(bin,'systemctl'),'#!/bin/sh\nexit 0\n',{mode:0o700})
  ]);
  const env={...process.env,HOME:home,PATH:[bin,dirname(process.execPath),'/usr/local/bin','/usr/bin','/bin'].join(':')};
  const install=(...args)=>execFileSync('bash',[script,...args],{env,stdio:'pipe'}).toString();
  const unitDir=join(home,'.config/systemd/user'), unit=join(unitDir,'opencode-session-scheduler.service');
  install();
  const generated=await readFile(unit,'utf8');
  assert.ok(generated.split('\n').includes('WorkingDirectory='+root));
  assert.ok(generated.split('\n').includes('ExecStart=/bin/bash "'+root+'/scripts/run-scheduler.sh"'));
  install(); // a repeated install must be idempotent.
  const legacy=generated.replace('WorkingDirectory='+root,'WorkingDirectory="'+root+'"');
  await writeFile(unit,legacy);
  assert.throws(()=>install(),/Existing service differs/);
  assert.equal(await readFile(unit,'utf8'),legacy);
  install('--replace');
  assert.equal(await readFile(unit,'utf8'),generated);
  const backup=(await readdir(unitDir)).find(name=>name.startsWith('opencode-session-scheduler.service.backup.'));
  assert.ok(backup);
  assert.equal(await readFile(join(unitDir,backup),'utf8'),legacy);
});
