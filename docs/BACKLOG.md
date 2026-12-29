# Backlog

One item per day, in this order.

| #   | Item                      | What it does                                                                                                                        | Status          |
| --- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| 1   | Backup reminder           | Quiet "No backup yet / Last backup N days ago · Back up now" on the plan once a finished workout is not in a backup for a week.     | Done 2026-12-08 |
| 2   | Progress per exercise     | Tap an exercise to see a small chart of the best set per session over time, from data already saved.                                | Done 2026-12-09 |
| 3   | Lighter week when stuck   | Stall detection already exists. When several lifts stall, or after about six weeks, suggest one deload week: fewer sets, same load. | Done 2026-12-11 |
| 4   | Weekly summary            | One line on the plan, e.g. "This week: 3 of 4 workouts · 2 lifts improved", reusing the finish-screen comparison.                   | Done 2026-12-12 |
| 5   | Exercise previews offline | Keep demo poster images on the phone so guides are not blank with poor gym signal. Videos stay online.                              | Done 2026-12-14 |

From the code review on 2026-12-15, reordered on 2026-12-18 to prepare the data for a possible backend and login later (neither is planned yet):

| #   | Item                               | What it does                                                                                                                                                                                             | Status          |
| --- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| 6   | Rescue button for unreadable data  | When saved data cannot be opened, offer "Download my data" next to Retry, so records are never stuck on the phone.                                                                                       | Done 2026-12-16 |
| 7   | Close forgotten workouts on return | The 6-hour auto-finish only runs on a full load. Also run it when the app comes back to the front.                                                                                                       | Done 2026-12-17 |
| 8   | Workout done early frees its day   | Doing Thursday's workout on Tuesday still shows it again on Thursday. Free that day for a moved workout.                                                                                                 | Done 2026-12-18 |
| 11  | One copy of repeated code          | Counting sets, sorting sessions and splitting off forearm exercises are each written in two or three places.                                                                                             | Done 2026-12-20 |
| 10  | Push-up target per date            | Raising the daily target re-scores old days and wipes the streak. Remember which target applied on each date.                                                                                            | Done 2026-12-25 |
| 13  | Smaller saved workouts             | Each session stores the full exercise text, about 80% of the data. Keep the sets and targets only. Converts saved data: show a short plan first.                                                         | Done 2026-12-28 |
| 14  | Each workout saved separately      | All data is one record, so every save rewrites everything. One record per workout is faster and ready for syncing. Converts saved data: show a short plan first.                                         | Done 2026-12-29 |
| 15  | Screen stays awake while resting   | During a workout the screen can lock mid-rest, which pauses the timer and its vibration. Keep it awake while a workout is open, and announce "Ready" to screen readers.                                  | Next            |
| 16  | One reminder at a time on the plan | Backup, missed-workout, lighter-week and baseline notes can stack inside the main card and push Start down. Show the most important one, below the main button.                                          | To do           |
| 17  | Jump to an exercise by name        | Mid-workout the progress bar has no names. Tapping "Exercise 3 of 10" opens a list with ticks, for when a machine is taken.                                                                              | To do           |
| 18  | Honest supplement totals           | With no product label it shows "0 kcal" and then says unknown. Show "Label needed" instead of zero.                                                                                                      | To do           |
| 19  | Small design fixes                 | Styled dialogs instead of browser pop-ups for cancel and remove, no success tick on "Workout cancelled", keep focus after a set, readable "Skip today" (4.1:1 now), one date format, no lone last words. | To do           |
| 9   | Faster saves                       | Each save validates all data three times and builds a full backup to measure its size. Do what is left of this after 14.                                                                                 | To do           |
| 12  | Run checks once per push           | `check.yml` and `deploy.yml` run the same tests on `main`. Skip `check.yml` there.                                                                                                                       | To do           |

Items 15–19 come from the design critique on 2026-12-25 (score 30/40); they follow the data work in items 13 and 14.
