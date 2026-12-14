# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Static HTML/CSS/JS with no build step, hosted on GitHub Pages (public repo or-menachem/psychometric-practice). Progress in Supabase (project gdvzyfmcuzvxnzkydvlp) through the publishable key. Installable to the phone home screen (web manifest + service worker).

## Users

Two friends (Or and a friend) preparing for the Israeli psychometric entrance exam (NITE), target sitting: spring / April 2027. Hebrew speakers. They mostly study in short bursts on the go: 5 to 15 minute sessions on a phone, often one-handed, in between other things. Full timed exams happen occasionally, but quick drills are the daily habit.

## Product Purpose

Practice only on real past questions: every question, answer, passage, essay prompt, sample essay and score table comes from the 20 official NITE practice booklets (winter 2021 to autumn 2026). The app never invents questions or explanations. Success is the two of them practicing often, revisiting their mistakes until they stick, and seeing their estimated score rise before April.

## Positioning

A private, two-person training ground built only from the official booklets, matched to the new exam format (verbal + quant + writing task; English is no longer part of the main exam). It is not a commercial prep course and makes no claims beyond the booklets.

## Operating Context

- Phone first, Hebrew, right to left. Used on the move: bus, breaks, before sleep.
- Questions are shown as image crops of the original booklet pages (exact wording, figures and answer layout); answers are tapped as buttons (1)-(4).
- Shared passages, charts and tables are shown above the questions that use them.
- Light or dark follows the phone.

## Capabilities and Constraints

- Pick-a-name profiles, no passwords; progress synced online.
- Modes: drills by question type / math topic / year (mixed across all 20 exams); single timed chapter (20 min); full timed exam (4 chapters) with NITE score estimate from that booklet's own tables; mistakes deck (wrong answers return next day, leave after two correct answers, 3 days apart); writing task (30 min timer) with the booklet's sample essays; side-by-side comparison of both users.
- After answering: official correct answer only. No AI explanations (Or's decision).
- Math topic labels for quant questions are auto-assigned and may be imperfect; question types come from the booklets.
- 1,720 questions total; question images are 1160 px wide crops, small text on phone width, so zooming must stay easy.

## Evidence on Hand

- 20 NITE booklets in the project files; extracted images in `img/`, data in `data/manifest.json`.
- No testimonials, users beyond the two friends, or score outcomes exist; do not invent any.

## Product Principles

1. Real questions only. Nothing on screen pretends to be official content that is not.
2. One tap to start practicing. A short session should begin in seconds.
3. Mistakes are the curriculum: the review deck is a first-class habit, not a side page.
4. Progress is shared between the two friends, encouraging and not punishing.
5. Reading the booklet crop comfortably on a phone beats any decoration.

## Accessibility & Inclusion

Hebrew RTL throughout. Large tap targets for one-handed use. Booklet images must support zoom. Respect system dark mode and reduced motion.
