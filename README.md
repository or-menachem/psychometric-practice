# פסיכומטרי · תרגול

A phone-first Hebrew practice app for the Israeli psychometric exam (new format: verbal, quant, writing task).
All questions come only from the 20 official NITE practice booklets (winter 2021 to autumn 2026); nothing is invented.

- Questions are image crops from the booklets, with the official answer keys and score-estimate tables.
- Pick-a-name profiles (no password); progress is stored in Supabase.
- Modes: drills by question type / math topic / year, timed chapters, full timed exams with NITE score estimate, mistakes deck, writing task with sample essays, side-by-side comparison.

`tools/` holds the scripts that extracted the images and data from the PDFs (PyMuPDF).
Math topic labels for quant questions are assigned automatically by keywords and may be imperfect.
