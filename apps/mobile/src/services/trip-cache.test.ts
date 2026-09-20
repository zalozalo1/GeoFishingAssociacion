import assert from 'node:assert/strict';
import test from 'node:test';

import type { TripFeedItem } from '@/types/models';

import {
  withCommentCountMoved,
  withFirstPageOnly,
  withTripRemoved,
  withTripReplaced,
  type TripFeedPages,
} from './trip-cache';

function feedItem(id: string, overrides: Partial<TripFeedItem> = {}): TripFeedItem {
  return {
    id,
    userId: 'user-1',
    author: { id: 'user-1', name: 'Angler', avatar: null },
    spotName: `Spot ${id}`,
    spot: null,
    fishingMode: 'shore',
    participants: '',
    participantMembers: [],
    targetSpecies: '',
    equipment: 'Rod',
    baits: ['Corn'],
    waterTemperature: null,
    airTemperatureC: null,
    windSpeedKph: null,
    airPressureHpa: null,
    weatherSummary: null,
    weatherDescription: null,
    weatherSource: null,
    weatherObservedAt: null,
    catchRating: null,
    catchReview: null,
    notes: '',
    latitude: 41.7,
    longitude: 44.8,
    startedAt: '2026-08-20T08:00:00Z',
    endedAt: '2026-08-20T12:00:00Z',
    updatedAt: '2026-08-20T12:00:00Z',
    version: 1,
    photoCount: 0,
    galleryMediaCount: 0,
    reactionCount: 0,
    commentCount: 3,
    viewerReaction: null,
    coverPhotoId: null,
    coverMediaKind: 'image',
    ...overrides,
  };
}

function pages(...ids: string[][]): TripFeedPages {
  return {
    pages: ids.map((page, index) => ({
      items: page.map((id) => feedItem(id)),
      nextCursor: index === ids.length - 1 ? null : `cursor-${index}`,
    })),
    pageParams: ids.map((_page, index) => (index === 0 ? null : `cursor-${index - 1}`)),
  };
}

test('an edited trip is rewritten in the page that already holds it', () => {
  const data = pages(['a', 'b'], ['c']);
  const edited = feedItem('c', { spotName: 'Renamed', version: 2 });

  const next = withTripReplaced(data, edited);

  assert.equal(next.pages[1]?.items[0]?.spotName, 'Renamed');
  assert.equal(next.pages[1]?.items[0]?.version, 2);
  // Pages the trip is not on are untouched, and the cursors that page them survive.
  assert.deepEqual(next.pages[0]?.items.map((item) => item.id), ['a', 'b']);
  assert.equal(next.pages[0]?.nextCursor, 'cursor-0');
  assert.notEqual(next, data);
});

test('replacing a trip the feed does not hold changes nothing about it', () => {
  const data = pages(['a']);
  const next = withTripReplaced(data, feedItem('elsewhere'));

  assert.deepEqual(next.pages[0]?.items.map((item) => item.id), ['a']);
});

test('a deleted trip leaves the feed without refetching the pages around it', () => {
  const data = pages(['a', 'b'], ['c', 'd']);

  const next = withTripRemoved(data, 'c');

  assert.deepEqual(next.pages.map((page) => page.items.map((item) => item.id)), [['a', 'b'], ['d']]);
  assert.equal(next.pages.length, 2);
});

test('a comment moves one card\'s total and no other', () => {
  const data = pages(['a', 'b']);

  const added = withCommentCountMoved(data, 'a', 1);
  assert.equal(added.pages[0]?.items[0]?.commentCount, 4);
  assert.equal(added.pages[0]?.items[1]?.commentCount, 3);

  // Deleting a root takes its replies with it, so the total moves by more than one.
  const removed = withCommentCountMoved(added, 'a', -3);
  assert.equal(removed.pages[0]?.items[0]?.commentCount, 1);
});

test('a total never renders as a negative number', () => {
  // A page fetched before someone else deleted a comment carries a count that is already
  // too high for the delete about to be applied to it.
  const data = pages(['a']);

  assert.equal(withCommentCountMoved(data, 'a', -9).pages[0]?.items[0]?.commentCount, 0);
});

test('trimming leaves one page and the cursor that fetched it', () => {
  const data = pages(['a'], ['b'], ['c']);

  const next = withFirstPageOnly(data);

  assert.deepEqual(next.pages.map((page) => page.items.map((item) => item.id)), [['a']]);
  assert.deepEqual(next.pageParams, [null]);
});

test('trimming a feed that is already one page hands back the same object', () => {
  const data = pages(['a']);

  assert.equal(withFirstPageOnly(data), data);
});
