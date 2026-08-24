import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const card = readFileSync(new URL('./trip-post-card.tsx', import.meta.url), 'utf8');
const feed = readFileSync(new URL('../app/(tabs)/trips.tsx', import.meta.url), 'utf8');
const profile = readFileSync(new URL('../app/(tabs)/profile.tsx', import.meta.url), 'utf8');

test('a feed row can be skipped when its trip has not changed', () => {
  assert.match(card, /export const TripPostCard = memo\(TripPostCardView\)/);
});

test('the card takes the trip back rather than having it captured for it', () => {
  // Zero-argument handlers force the parent to build one closure per row per render, which
  // makes every card's props new and skips the memo above.
  assert.match(card, /onOpen: \(trip: TripFeedItem\) => void/);
  assert.match(card, /onEdit: \(trip: TripFeedItem\) => void/);
  assert.match(card, /onDelete: \(trip: TripFeedItem\) => void/);
  assert.match(card, /onReact: \(trip: TripFeedItem, reaction: Reaction \| null\) => void/);
});

test('both screens hand the card stable handlers', () => {
  for (const [name, source] of [['feed', feed], ['profile', profile]] as const) {
    // The handler identities come from useCallback, not from an arrow built in render.
    assert.match(source, /const openTrip = useCallback\(/, name);
    assert.match(source, /const editTrip = useCallback\(/, name);
    assert.match(source, /const reactToTrip = useCallback\(/, name);
    assert.match(source, /onDelete=\{confirmDelete\}/, name);
    assert.match(source, /onEdit=\{editTrip\}/, name);
    assert.match(source, /onOpen=\{openTrip\}/, name);
    assert.match(source, /onReact=\{reactToTrip\}/, name);
    // ...and none of them is re-wrapped inline at the call site, which would undo it.
    assert.doesNotMatch(source, /onReact=\{\(reaction\)/, name);
    assert.doesNotMatch(source, /onDelete=\{\(\) =>/, name);
  }
});

test('the feed renders rows through one stable renderItem', () => {
  assert.match(feed, /const renderTrip = useCallback\(/);
  assert.match(feed, /renderItem=\{renderTrip\}/);
});
