import assert from 'node:assert/strict';
import test from 'node:test';

import { requireSuccessfulRefresh } from './refresh-outcome';
import { resolveApiUrl, responseErrorMessage } from './api-config';

test('auto API configuration follows the current Expo development host', () => {
  assert.equal(resolveApiUrl('auto', '192.168.100.7:8081'), 'http://192.168.100.7:8000');
  assert.equal(resolveApiUrl('auto', 'exp://10.0.2.2:8081/--/'), 'http://10.0.2.2:8000');
});

test('an explicit production API URL is preserved and normalized', () => {
  assert.equal(resolveApiUrl('https://api.example.com/', null), 'https://api.example.com');
});

test('FastAPI validation details become readable field messages', () => {
  assert.equal(responseErrorMessage({ detail: [
    { loc: ['body', 'email'], msg: 'value is not a valid email address' },
    { loc: ['body', 'password'], msg: 'String should have at least 10 characters' },
  ] }), 'email: value is not a valid email address\npassword: String should have at least 10 characters');
});

test('an authoritative refresh 403 is propagated instead of masking it with the original 401', () => {
  const forbidden = Object.assign(new Error('Account is suspended'), { status: 403 });
  assert.throws(
    () => requireSuccessfulRefresh({ kind: 'failed', error: forbidden }),
    (error) => error === forbidden && (error as { status: number }).status === 403,
  );
});

test('a transient refresh failure is propagated as transient and does not become an auth denial', () => {
  const networkFailure = new TypeError('Network request failed');
  assert.throws(() => requireSuccessfulRefresh({ kind: 'failed', error: networkFailure }), (error) => error === networkFailure);
});
