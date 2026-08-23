# Mobile design system

The Expo application composes one set of tokens and a small primitive library instead of
per-screen styling. A change to the palette, the rhythm, or the type scale lands on every
surface at once, and a new screen inherits the app's look without inventing anything.

## Principles

1. **Tokens, never literals.** Colours, spacing, radii, type, elevation and motion come
   from `src/constants/theme.ts`. A raw hex or an off-grid pixel value in a screen is a bug.
2. **Content leads.** A trip is a photo, a place and a story; chrome sits around it, never
   in front of it. One primary action per screen.
3. **Destructive actions require intent.** Delete lives in an overflow sheet behind an
   explicit tap, never beside the content it would remove.
4. **Every touch answers.** Reactions spring, sheets slide, buttons dip. Nothing waits for
   a round trip before acknowledging the gesture.
5. **Skeletons, not spinners.** First loads render the shape of the content that is coming
   so the layout settles instead of jumping.
6. **Progressive disclosure.** Summaries expand on demand: reaction breakdowns, thread
   replies, clamped notes.
7. **Reach and readability.** Targets are at least 44pt, content is capped at a comfortable
   measure, and layouts respond to width and font scale.
8. **State is spoken.** Loading, empty, error, refreshing and busy each have a designed
   treatment with an accessible label or live region.

## Tokens

| Group | Where | Notes |
| --- | --- | --- |
| `colors` | `constants/theme.ts` | Semantic roles (`background`, `surface`, `ink`, `muted`, `primary`, `danger`, …) over a private ramp. Expressive accents — amber, coral, violet — are always paired with a label. |
| `spacing` | 4pt scale | `xs 4`, `sm 8`, `md 12`, `lg 16`, `xl 24`, `xxl 32`, `huge 44`. |
| `radii` | `xs 8` → `xl 28`, `pill` | Cards use `lg`, sheets `xl`, chips `pill`. |
| `type` | `display`, `title`, `heading`, `subhead`, `body`, `bodyStrong`, `callout`, `caption`, `overline` | Size and weight move together; screens spread a role rather than setting `fontSize`. |
| `shadow` | `sm`, `md`, `lg` | iOS shadow plus Android elevation in one object. |
| `motion` | `fast 120`, `base 200`, `slow 320` | Animation durations. |
| `layout` | `maxWidth 720`, `wideMaxWidth 860`, `touch 44`, `breakpoint` | Reading measure and the minimum target. |
| `tintForName` | — | Deterministic avatar colour, so a member looks the same on every screen. |

## Primitives

`src/components/ui/` exports the shared parts:

- **buttons** — `Button` (`primary`/`secondary`/`ghost`/`danger`, three sizes, optional
  icons), `IconButton`, `FloatingActionButton`.
- **surfaces** — `Card`, `SectionHeader`, `Avatar`, `Chip`, `Badge`, `StatTile`.
- **inputs** — `Field` (focus/error/hint/counter in one control), `SegmentedControl`.
- **feedback** — `Skeleton`, `FeedSkeleton`, `EmptyState`, `LoadingState`, `ErrorState`,
  `InlineError`.
- **sheet** — `BottomSheet` (spring entry, drag-to-dismiss) and `SheetAction`.

Feature components that are shared across screens live beside them: `trip-post-card`,
`reaction-bar`, `reaction-tray`, `reaction-summary-sheet`, `comment-thread`,
`comments-sheet`.

## Interaction patterns

**Reactions.** A tap on the react button toggles the default reaction with an optimistic
count and a spring. Holding it floats `ReactionTray` just above the button and keeps
following the same finger: slide onto a reaction — the aim band is taller and wider than
the island, so sliding sideways along the button row aims too — and let go to pick it.

Three things make that one gesture survive a scrolling list. The island takes no touches
of its own while the finger is down (`pointerEvents="none"`), because the touch is still
held by the button underneath and a modal window would cancel it outright. The button
returns `true` from `onResponderGrant` and refuses termination while the island is open,
so the list cannot snatch the drag the moment the finger moves; the price is that a scroll
started on that one small button does not scroll. And if the touch is lost anyway — or
simply lifted without aiming — the island is *pinned* rather than dismissed: with no touch
in flight it re-renders into a window of its own, where its reactions can be tapped, and a
tap outside dismisses it.

A double tap on a trip photo adds a reaction and plays a burst; it never removes one,
because an accidental double tap must not undo something. The summary row reads "You and 4
others" and opens `ReactionSummarySheet`, which fetches `/trips/{id}/reactions` on demand
and is also where screen readers, which cannot drag, are sent to choose.

**Comments.** `CommentsSheet` rises over the trip you are already reading rather than
pushing a screen, so closing it returns you exactly where you were, and it fetches nothing
until it is opened. Inside: tinted bubbles, the viewer's own comments tinted differently,
replies indented behind a rail, and hidden replies loaded by an explicit "Show N more
replies". Replying focuses the composer and shows a cancellable banner; posting shows a
"Posting your comment…" row and only clears the draft once the server has accepted it.
Deleting is behind a long press or "More". The grabber drags the whole sheet away.

**Map.** The map fills the screen under a compact header. Saved spots ride along the
bottom in a snapping carousel that stays in sync with the pins — swiping a card selects
its pin and moves the camera, tapping a pin scrolls the carousel to its card — and because
there is nothing to pull down, refreshing has its own control in the header.

**Feeds.** The journal is the club's shared feed; a member's own trips live on their
profile, under a `Photos | Posts` switch. Both render skeleton posts on first load, keep
content visible during refetches, and close with an end-of-feed note rather than silence.

## Adding a screen

1. Start from `SafeAreaView` with `colors.background`, cap content at `layout.maxWidth`.
2. Use `SectionHeader` for structure and `Card`/`Chip`/`StatTile` for content blocks.
3. Give the query its four states: skeleton, empty (with a next action), error with retry,
   and `InlineError` for a failed background refresh.
4. Put secondary or destructive choices in a `BottomSheet`, not inline.
5. Label every control: `accessibilityRole`, `accessibilityLabel`, and a hint where the
   gesture is not obvious.
