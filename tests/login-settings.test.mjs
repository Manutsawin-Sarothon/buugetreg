import test from 'node:test';
import assert from 'node:assert/strict';
import {isLocalLoginEnabled} from '../src/login-settings.mjs';

test('local default enables REG login without a set command', () => {
  assert.equal(isLocalLoginEnabled({host:'127.0.0.1'}), true);
  assert.equal(isLocalLoginEnabled({host:'localhost'}), true);
  assert.equal(isLocalLoginEnabled({host:'::1'}), true);
});
test('ENABLE_REG_LOGIN=0 can still disable local login', () => {
  assert.equal(isLocalLoginEnabled({host:'127.0.0.1',envValue:'0'}), false);
});
test('external interfaces must not accept passwords, even if explicitly enabled', () => {
  for (const host of ['0.0.0.0','::','10.0.0.2','example.com']) {
    assert.equal(isLocalLoginEnabled({host,envValue:'1'}), false);
    assert.equal(isLocalLoginEnabled({host}), false);
  }
});
