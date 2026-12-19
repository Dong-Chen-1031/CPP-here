# Product events

The editor sends product events to PostHog through `track()` in
`src/lib/productEvents.ts`; the `ProductEvents` type there lists every event
and its properties. Privacy mode loads no PostHog and `track()` drops
everything.

Names are `object_past_tense_verb`. Success and failure are a property of one
event, not two events. Times are whole milliseconds in `*_ms`, sizes are
`*_bytes`, code length is `code_lines`. Every event from `track()` also
carries `compiler_mode` (the setting: auto, browser or server) and
`ui_language`.

Events never carry the whole code, input or output. They carry the header
names, a hash of the code and at most five compiler errors and warnings,
200 characters each. These quote the code: identifiers, and the text of
`#error` and `static_assert` word for word.

## code_built

Sent once for every build the user starts with Run or Run all, whichever
compiler builds it and however it ends. Background warm-ups are not builds.

| Property                        | Meaning                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------ |
| `outcome`                       | unavailable: the compiler could not be used (network, outage, crash)                 |
| `forced`                        | a button picked the compiler, such as "retry on the server"                          |
| `fallback_from`                 | auto mode could not use this compiler and built with the other                       |
| `duration_ms`                   | from Run to the result: what the user waited                                         |
| `compile_ms`                    | the compile worker's time, or the builder node's, which includes getting a container |
| `request_ms`                    | server: the request's round trip, compile included                                   |
| `verify_ms`                     | server: waiting for Turnstile                                                        |
| `download_ms`, `pch_wait_ms`    | browser: waiting for the compiler download, or the PCH download                      |
| `cache`                         | page: this page's cache of recent builds; server: the builder node's cache           |
| `cold`, `warmed`                | browser: the worker loaded the compiler for this build; a warm-up had run            |
| `used_pch`, `used_includes_pch` | browser: the PCH of bits/stdc++.h, or one made of the code's includes                |
| `needs_exceptions`              | browser: failed because the in-browser compiler has no C++ exceptions                |
| `code_hash`                     | not cryptographic; same code and standard, same hash                                 |
| `error_count`, `errors`         | compile errors only                                                                  |
| `error`                         | unavailable only: why                                                                |

Where the time goes:

- server: `duration_ms` ≈ `verify_ms` + `request_ms`, and `request_ms` −
  `compile_ms` is the network and the Worker (a builder node waiting for a
  container counts in `compile_ms`);
- browser: `duration_ms` ≈ `download_ms` + `pch_wait_ms` + waiting for a
  warm-up + `compile_ms`.

Compare the two compilers on `outcome = success` and `cache = none`: a page
cache hit takes about 0 ms.

## run_finished

Sent once the programs of a run have all ended, or when the run is stopped
(the stop button, a new run, closing the tab): the cases that had not ended
count as `stopped`. A single run is a run of one case.

`accepted` and `wrong_answer` count the cases with an expected output;
`no_expected` counts those without one that ended normally. `input_bytes` and
`output_bytes` are sizes only, and `runtime_errors` holds up to 3 distinct
messages.

## server_build_completed

Sent by the builder node (`backend/router/build.py`) for every request to
`/api/build`, when `POSTHOG_API_KEY` is set. It uses the browser's
`X-PostHog-Distinct-ID` and `X-PostHog-Session-ID`, which the frontend sends
and the Worker forwards. Without them it goes to one shared ID,
`cpp-here-builder-anonymous`, with no person profile, so it does not count
as another unique user; `has_client_id` tells them apart.

It is the server's own count, not to be added to `code_built`: the difference
from `code_built` with `compiler = server` is roughly the builds of users who
block PostHog.

## Other events

- `browser_compiler_warmed_up` is sent only when a warm-up did something.
- `setting_changed` for `privacy_mode` is only ever `false`: turning privacy
  mode off is reported by the page it reloads into. Turning it on is not
  recorded; `privacy_mode_dialog_opened` records that the confirmation dialog
  was opened, not whether the user went on.
- `setting_changed` for `time_limit` is sent once per change that takes
  effect, in seconds; -1 is no limit.

## Earlier events

Events before this design, for insights that span both:

| Old                                  | Now                                                        |
| ------------------------------------ | ---------------------------------------------------------- |
| `code_run`                           | `code_built` with `trigger = run`, `outcome = success`     |
| `code_run_all`                       | `code_built` with `trigger = run_all`, `outcome = success` |
| `code_build_failed`                  | `code_built` with `outcome` compile_error or unavailable   |
| `code_build_cancelled`               | `code_built` with `outcome = cancelled`                    |
| `browser_compiler_build`             | `code_built` with `compiler = browser`                     |
| `browser_compiler_download`          | `browser_compiler_download_finished`                       |
| `cta_start_coding_clicked`           | `start_coding_clicked` with `location = cta`               |
| `settings_language_changed`          | `setting_changed` with `setting = ui_language`             |
| `settings_compiler_changed`          | `setting_changed` with `setting = compiler_mode`           |
| `settings_language_features_changed` | `setting_changed` with `setting = language_features`       |
