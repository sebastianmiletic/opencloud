import test from 'node:test';
import assert from 'node:assert/strict';
import { fireRemoteAction, isFireTV, isNativeFireTV } from '../js/fire-tv.js';

test('Fire TV mode activates for Fire TV sticks and explicit Fire TV links', () => {
  for (const device of ['AFTSSS', 'AFTKA', 'AFTMM']) {
    assert.equal(isFireTV(`Mozilla/5.0 (Linux; Android 9; ${device} Build/PS7633) Silk/130.3.1 Mobile Safari/537.36`), true);
  }
  assert.equal(isFireTV('Mozilla/5.0 (X11; Linux x86_64) Silk/130.3.1'), false);
  assert.equal(isFireTV('Mozilla/5.0 (X11; Linux x86_64) Silk/130.3.1', '?firetv=1'), true);
  assert.equal(isFireTV('Mozilla/5.0 (Linux; Android 11; KFTRWI) Silk/130.3.1'), false);
  assert.equal(isFireTV('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1) Mobile Safari/604.1'), false);
});

test('the APK is distinguishable from a Fire TV Silk session and a TV link', () => {
  const userAgent = 'Mozilla/5.0 (Linux; Android 9) Chrome/130 Mobile Safari/537.36 OpenCloudFireTV/1.0';
  assert.equal(isFireTV(userAgent), true);
  assert.equal(isNativeFireTV(userAgent), true);
  assert.equal(isNativeFireTV('Mozilla/5.0 (Linux; Android 9; AFTKA) Silk/130.3.1'), false);
});

test('Fire TV legacy Back and media codes map to web controls without capturing text keys', () => {
  assert.equal(fireRemoteAction('Unidentified', 4), 'back');
  assert.equal(fireRemoteAction('Unidentified', 179), 'toggle');
  assert.equal(fireRemoteAction('Unidentified', 227), 'rewind');
  assert.equal(fireRemoteAction('Unidentified', 228), 'forward');
  assert.equal(fireRemoteAction('MediaPause', 0), 'pause');
  assert.equal(fireRemoteAction('Enter', 13), '');
  assert.equal(fireRemoteAction('ArrowLeft', 37), '');
});
