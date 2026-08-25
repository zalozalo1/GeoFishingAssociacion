import assert from 'node:assert/strict';
import test from 'node:test';

import {
  countLabel,
  DEFAULT_LANGUAGE,
  SUPPORTED_LANGUAGES,
  translate,
} from '@/i18n';
import { en } from '@/i18n/en';
import { ka } from '@/i18n/ka';
import { ru } from '@/i18n/ru';
import { relativeTime } from '@/utils/format';

test('Georgian is the deterministic first-launch language', () => {
  assert.equal(DEFAULT_LANGUAGE, 'ka');
  assert.deepEqual(SUPPORTED_LANGUAGES, ['ka', 'en', 'ru']);
  assert.equal(translate(DEFAULT_LANGUAGE, 'Settings'), 'პარამეტრები');
});

test('English remains a complete selectable language', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(ka).sort());
  assert.equal(translate('en', 'Settings'), 'Settings');
  assert.equal(countLabel(1, 'comment', 'en'), '1 comment');
  assert.equal(countLabel(2, 'comment', 'en'), '2 comments');
});

test('Russian has a bundled translation for every source key', () => {
  assert.deepEqual(Object.keys(ru).sort(), Object.keys(ka).sort());
  assert.equal(translate('ru', 'Settings'), 'Настройки');
});

test('count wording uses each language plural rules', () => {
  assert.equal(countLabel(2, 'comment', 'ka'), '2 კომენტარი');
  assert.equal(countLabel(1, 'comment', 'ru'), '1 комментарий');
  assert.equal(countLabel(2, 'comment', 'ru'), '2 комментария');
  assert.equal(countLabel(5, 'comment', 'ru'), '5 комментариев');
});

test('relative time does not depend on Intl constructors missing from Hermes', () => {
  const fiveMinutesAgo = new Date(Date.now() - 5 * 60_000 - 100).toISOString();
  assert.equal(relativeTime(fiveMinutesAgo, 'ka'), '5 წთ წინ');
  assert.equal(relativeTime(fiveMinutesAgo, 'ru'), '5 мин назад');
  assert.equal(relativeTime(fiveMinutesAgo, 'en'), '5m ago');
});

test('interpolation is locale-specific and stays offline', () => {
  assert.equal(
    translate('ka', 'Replying to %{name}', { name: 'ნინო' }),
    'ნინო-ს პასუხობთ',
  );
  assert.equal(
    translate('ru', 'Replying to %{name}', { name: 'Нино' }),
    'Ответ для Нино',
  );
});
