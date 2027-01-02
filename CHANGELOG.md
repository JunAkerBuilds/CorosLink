# Changelog

C-LINK desktop betas (`vX.Y.Z-clink.N`). They go to CorosLink installs on a Mac that opted in to C-LINK, to earlier
C-LINK betas, and to anyone who downloads them from the release page. Each section here is also that release's notes on GitHub.

## [0.2.0-clink.21] - 2027-01-02

### New
- C-LINK speaks Vietnamese. Pick it in Settings or in the intro.
- Coach: COROS replaced some of its tools on 17 December and added new ones. If all your COROS tools were on, the nine
  new ones that only read, such as activity details, sleep stages and saved routes, come on by themselves. Coach says
  which, because your AI provider can then see that data too. Tools that change or send data stay off, and so does
  anything you switched off. Coach settings now lists the tools that only read apart from the rest.
- Studio: Watchmaker accepts Claude Code signed in with an Anthropic Console account, and says that usage may be billed
  to it. If it still says you aren't signed in, run `claude auth login --console`.

### Changes
- Linux: the watch connects without pairing first, as on macOS and Windows, and pairs only if the watch asks for it.
  Error logs give the system's reason when a connection fails. We haven't tried this on every watch, so please tell us
  how it goes, above all with an APEX 4.

### Fixes
- Body: a resting heart rate COROS gives no date for is no longer saved as today's, and an older reading shows its day.
  Wrong values saved by beta 20 aren't removed, so a few may remain.
- Sleep: an older night is no longer called last night, in Sleep, Health, the Dashboard and Coach.
- Activities from other apps: charts and heart rate zones are no longer mostly empty, and activities already here are
  fixed once from their saved file. The map shows even when the recording has no charts.
- Old activities uploaded to COROS late now come in: within a week, or with Sync now on Connections.
- Training Hub: COROS's own workouts show their names and descriptions, not codes such as W30074.
- Fuel and Body: drop-downs in a dialog open under their button again, so you can change the choice.
- Studio: translated weekday names no longer stay in English in languages a watch's template leaves out, such as
  Russian on NOMAD, and a weekday shown in all languages keeps its shadow, stroke and opacity.
- Studio: a message to Watchmaker stays in the chat you sent it from, and in its box until it is accepted. Pictures
  beyond the four a message takes stay in the box too.
- Linux: the window buttons no longer cover parts of the page, and the window has C-LINK's icon.
- Connections says plainly that Strava doesn't accept C-LINK yet, instead of a technical error.

Thanks to buigiaanfb1, Dornuslp, geokoko and Pull2MAX for their work on this release.

## [0.2.0-clink.20] - 2026-12-22

### New
- Activities: trim a recorded activity's start or end, or cut a part out of the middle, with Trim activity on its map.
  Its time, distance, laps, zones, charts and exports follow the part you keep, and Restore original brings the rest
  back. The recording itself isn't changed, and your phone still shows all of it.
- Route Studio: trim a route's start or end, or cut a part out.
- Studio: open a watch face from a COROS share link. Paste the link into Import; no COROS sign-in is needed.
- Studio: zoom in on the face up to 500%, with a pinch or ⌘ or Ctrl and a scroll, and group layers, such as hours,
  minutes and seconds, to pick and move them as one.
- Walks and hikes are sports of their own: separate filters on Activities, and their own colour, filter and weekly row
  on the Calendar, with the metres climbed. Coach can read them on their own too.
- Coach reads the sets your watch logged and a pool swim's lengths and sets, and finds exercises by muscle and equipment.
- Coach: OpenCode can be picked in setup.
- Strength workouts sent to COROS carry their muscle map.

### Changes
- Best efforts are timed by the watch's clock, stops included, as COROS does, so some of your times may read slower
  than before. Treadmill runs no longer set personal bests.
- Linux: C-LINK no longer writes sign-ins and keys to disk without a keyring such as GNOME Keyring or KWallet. They are
  kept only until you quit, and Reach from anywhere isn't available. Without a keyring, AI, calendar and media sign-ins
  saved by an earlier version have to be entered again.

### Fixes
- Dashboard: readiness matches the phone's, counting COROS's recovery, its HRV range and Illness mode, and Coach works
  it out the same way. The Sleep ring shows last night's score, never an older night's.
- Coach: Claude Code, OpenCode, Gemini CLI and Antigravity get more look-ups for a long question before they have to
  answer.
- Coach: workouts added to a plan keep their distance, and swim bests show on the best efforts card.
- Watch: pairing says what went wrong instead of "The watch is busy", and Cancel stops it.
- Watch: a sync with many new workouts no longer freezes the app.
- Local mode: when the watch can't be reached, C-LINK says the COROS import is paused, with a button that switches to
  Connected and brings your activities in.
- Media: Error logs note when a music sign-in page fails to load or keeps reloading, so a report shows what happened.
  Only the site's name and an error code are kept.
- Resting heart rate, training load and recovery update from COROS again. COROS moved them to new tools on
  17 December.
- COROS health reads the COROS server that holds your account, so European accounts get resting heart rate and
  training load.
- Training Hub: an exercise COROS left as a code (T1016) shows its name.
- Calendar: a week's totals and sport rows count only what your filters show, and hovering over a workout shows its full
  name.
- Calendar: a planned workout you both copy and move or remove in one edit keeps its copy, and Google Calendar's Connect
  works again after a first try that failed.
- Sports: outdoor and multi-pitch climbs show under Climbing.
- Route Studio: removing a point keeps the rest of the route as it was, a busy routing service no longer turns it into
  straight lines, and a saved ride you open again stays a ride. Hide clears the panels off the map. After an Undo, Sync,
  Export and Share take the line on the map, not the one saved before it.
- Studio: Real time in the simulation runs again, Widest values uses the longest day and month names, and Send can be
  tried again after it failed. An edit made just before you leave the editor is saved.
- Calendar: a move that failed part-way no longer leaves a second copy on COROS when you try it again.
- Strength: weights under 0.5 kg no longer open as hundreds of kilograms.
- Health: Illness mode can be turned on again after it stopped by itself.
- Media: a downloaded track you deleted can be downloaded again.

Thanks to Dornuslp and geokoko for their work on this release.

## [0.2.0-clink.19] - 2026-12-16

### New
- Workout Library: edit a saved workout in the library itself. Each workout has an Edit button that opens it in the
  builder, and Save changes writes it back in its place: in your COROS workout library when you're signed in to
  Training Hub (read again from COROS first, so what the builder can't show about a step survives), otherwise in the
  library on this computer. Days you've already planned it on stay as they were.
- Workout Library: planning a saved workout on a day can update the saved workout too, and workouts in your COROS
  library can now be removed from C-LINK.

### Fixes
- Studio: Create link (Send → COROS app) asks you to sign in again when your COROS session has run out, with your
  saved email filled in, instead of ending in an error.
- Studio: Escape in the COROS sign-in closes only the sign-in, not Send behind it.

## [0.2.0-clink.18] - 2026-12-13

### New
- Coach: edit a workout Coach suggests before you add it. Each step opens as a form in its sport's words, with every
  target COROS takes for that sport and your own zones; a gym workout's lifts change in place, with your last and best
  weights from the gym log; the pencil opens the whole workout with its day, pool length and notes. Coach's version
  stays one click away, and once the workout is yours Coach looks at your change and says what it thinks.
- Coach: health cards. Ask about readiness, resting heart rate, stress, daily activity, your body or last night's
  sleep and Coach answers with a card drawn from what your phone synced. The strength card shows the Strength page's
  3D figure coloured by fatigue.
- Coach: while Coach works you see each step it takes, then "Thought for…", which opens to what each step found.
  With no conversation open, Coach's home shows today's readiness, what is waiting for you and ways to start.
- Activities: running dynamics on a run's page and its splits: ground contact time, vertical oscillation and stride
  length, from the run's FIT file. Runs already on this computer with their FIT file get them once after the update.
- Local mode: with no phone paired, Effort, pace zones and the pace chart's zone colours come from the watch's own
  threshold pace and zones.

### Fixes
- Workouts sent to COROS are saved as Training Hub's own builder saves them: fixed climbing grades were one grade too
  hard, and COROS's pool lengths, HYROX stations, strength sets with no rest and COROS's limits now match.
- Coach: editing a HYROX workout keeps each station's sets and rest, and the station pickers list every station.
- Coach: a workout you declined stays declined, and a sync while Coach looks at your change no longer drops its note.
- Coach: a lift Coach wrote without a rest shows and saves the minute COROS gives it, not "No rest"; a pace range
  keeps what you type in each field.
- Coach on the phone: one card that can't be read no longer stops every question in its conversation.
- Temperatures follow your units: Fahrenheit when imperial, on activity weather, the Dashboard, the watch's
  thermometer range and Compare.
- Activities moved from CorosLink get their charts, map and laps from COROS, newest first, over the next few runs.
- Activities: the effort meter in the headline shows again.
- Sports: the pages no longer reload over and over once race predictions are saved.
- Route Studio: a reopened drawn route is edited point by point; dragging a point twice quickly keeps the line where
  you left it; Save, Sync, Export and Share wait while a leg is still routing; the climb stays with the part of the
  route that climbs.
- A screen, a Coach card or the side Coach that can't be drawn says so in its place, and the rest of C-LINK keeps
  working. Coach loads when first opened, and GPX imports and weekly backups run in the background.

## [0.2.0-clink.17] - 2026-12-10

### New
- Calendar sync: your activities and planned workouts go to Apple Calendar (iCloud, with an app-specific password) or
  Google Calendar (signed in with your own Google Cloud OAuth client), or out as an .ics file. Set it up under
  Connections; the Calendar page has Sync and Export. With auto-sync on it runs a few seconds after a change. Event
  text follows your language and units, and an event stays in your calendar after it ages past the lookback.
- Compare: put two to four activities side by side, from an activity's Compare button or by picking them on
  Activities. The picker suggests the last time on the same route, found from the GPS tracks. Two runs race each
  other round the route with splits, charts and zones; rides add the power curve and climbs; swims compare rep by rep
  and strength set by set. Two runs on different routes compare by effort, not the clock.
- Coach settings: write your own instructions for Coach, sent after its built-in ones with every question (the paired
  phone's too), and turn charts off so Coach draws one only when you ask.
- Activities: heart rate and pace are sorted into the six zones set on your watch, with COROS's names and colours.
  Time already counted in six zones is kept as it was.
- Dashboard: personal bests are tiles grouped by sport, race predictions are tiles, and the month card says how many
  days were trained and how many are planned.

### Fixes
- Watch: closing C-LINK while the watch was connecting showed "A JavaScript error occurred in the main process"
  (write after end). Closing now ends the link at once (#192).
- Watch: a link that dropped without C-LINK noticing is now noticed, and a sync, a face install or reading the face
  slots connects again and carries on. Disconnect and Cancel are not undone.
- Studio: Send to watch says "connected over Bluetooth" only while the link is up, "Connecting…" while it is being
  made, and the watch's connecting messages come in your language.
- Activities: a synced pool swim's lengths fill its Swim, Sets and Length-by-length cards.
- Activities: a strength workout corrected on the phone reads as you left it before this computer has its FIT file.
- Sports: a synced athlete's pages show their own numbers, never sample data.
- Activity and Body: Share shows only where the page has a web address, and a height or goal edit with no Fuel
  profile says so.
- Studio Community: the Animated ribbon marks the faces that are animated, not the ones tagged "anime".

## [0.2.0-clink.16] - 2026-12-09

### New
- Studio: Watchmaker, the AI designer, also runs on the Claude Code you installed and signed in to, as well as on the
  Codex CLI. With both, the name in the AI tab's bar switches between them. Claude Code uses Watchmaker's tools and
  its own web search; it can't generate pictures, so it draws artwork as shapes or works from a picture you attach.
- Studio: Watchmaker has a Model drop-down for each program. Claude Code offers Sonnet, Opus, Fable and Haiku, with
  Sonnet picked to begin with; Codex offers the models your account has, its default first.
- Studio: on a Mac, and on Linux with bubblewrap and socat, Claude Code also gets a shell in a temporary folder. Its
  commands can't write outside that folder or reach the network, and Claude Code won't start if it can't confine
  them. On Windows it works with Watchmaker's tools and the web only.

### Fixes
- Studio: a face opened with pictures over 1600 px on their long side has them scaled down to it and is saved that
  way, so editing stays fast. Image layers and the background picture, on the Current and Always-on screens, keep
  their place, size and crop. The watch gets the same face: every picture is drawn at the watch's own size.
- Studio: Replace on an image layer takes JPEG and WebP as well as PNG, and scales a large picture down as Add → Image
  does. It used to keep any PNG under 5 MB at its full pixel size.
- Maps: map areas download for a paired watch that isn't linked. The watch's model is read from its name; when the
  name doesn't say, pick the model from the list, as with no watch at all.
- Watch sign-in: a COROS server that doesn't answer is passed over and asked once more when the others don't know the
  account, and the message names it instead of blaming the connection.
- COROS sign-ins (the watch key, Training Hub and Studio): each step and COROS's answer go to Diagnostics. Never your
  email, password, code or token.

## [0.2.0-clink.15] - 2026-12-08

### New
- Rename an activity and say how it went: a pencil by the name renames it here and on COROS, and "How it went" takes
  how hard it felt and a note, which go to your COROS account when you're signed in. .fit and .tcx files on this
  computer can be imported to COROS.
- The workout builder matches Training Hub: steps, targets and intensities are the ones COROS offers, so a workout
  made on either side can be edited on the other. Climbs have onsight and level grades, routes, and rests with no
  grade; targets can be a percent of max heart rate, heart rate reserve, threshold heart rate, threshold pace or FTP,
  or an Effort Pace. What the editor can't show is kept as COROS has it.
- Download map areas now, copy them later: map areas can be kept on this computer, so the watch doesn't have to be
  plugged in while they download. Pick your watch model when none is connected, copy a download to the watch when you
  plug it in, and delete one you no longer need.
- Shape a watch face by dragging: handles on the face stretch and rotate a part and move its digits, and it lines up
  with the others as you drag. A part can match another's height, and the inspector gains the backdrop, masks and a
  chart's graph.
- Windows on ARM has its own installer (`-arm64.exe`). Download it from this page once; after that it updates itself.
  The x64 installer is now named `-x64.exe`.

### Fixes
- Activities: the Weather, Time, Effort and In the week cards are redrawn, and Summary is now Coach's take.
- An activity renamed on COROS takes its new name here.
- Workouts: a climb made in Training Hub can be saved from C-LINK.
- Workouts: a warm-up can go ahead of a workout that opens with a repeat.
- Coach: a question from the phone shows the question, and names the data sent with it.
- Maps: a copy to the watch that fails says so, and a stopped download leaves no half file.
- Studio: Community shows every face as its own card.

## [0.2.0-clink.14] - 2026-12-07

### New
- Set your Fuel targets here: your body, goal and macros can be set on this computer, not only in the phone app.
  Lose, maintain, gain, or a daily target of your own, with macros in grams, grams per kilo or percent. A logged
  food can move to another meal.

### Fixes
- Dashboard and Sports open faster: best efforts are worked out in the background.
- Dashboard: a personal best opens its activity.
- Map areas download again after COROS moved its map page.
- A Dock click while C-LINK is still starting no longer crashes it.
- Updates: a bullet in the release notes stays whole.
- Music: a song with accents in its name is no longer copied to the watch twice.
- Studio: faces with the default slot icons are accepted on APEX 4 and similar watches.
- Waking the computer is no longer logged as a freeze.
- Studio: an export error names the sprite or file it refused, and a failed build is written to Error logs.

## [0.2.0-clink.13] - 2026-12-03

### New
- One page for a strength workout: your watch's workouts are on the Strength tab, and each one shows the muscles it
  worked on a 3D figure you can turn. Workouts logged only on the watch count, and their sets can be edited here. A
  planned workout keeps its exercises and supersets.
- Coach answers with cards drawn from your own data: fitness, fatigue and form, zones week by week, trends, best
  efforts, lift progress, a race outlook, every run on the same route, and the reps of one session.
- Coach is easier to start. C-LINK has no AI of its own; Coach now shows the ways to give it one: sign in with an
  account, use an API key, or run a model on this computer. Default names the model your account actually uses, and
  the conversation list and side panel can be dragged wider.
- C-LINK in French: choose Français under Language & units.

### Fixes
- Activities: older COROS history comes in, going back through your account.
- Strength: warm-up, cool-down and rest sets no longer count as working sets.
- Coach: a new conversation's title no longer gives up after 15 seconds.
- Coach: a question asked while it's answering waits its turn.
- Antigravity runs on your own agy CLI when it's installed, with no download.
- A second Escape asks before closing a dialog with unsaved changes.
- Lighter on your computer: hidden screens stop checking for changes.
- Fuel: Body and goal shows your weight trend and progress to the goal.

## [0.2.0-clink.12] - 2026-12-02

### New
- Strength workouts show the sets your watch logged (reps, weight and the rests between them), even when you didn't
  log the session on your phone. Workouts already here get their sets at the next launch; your phone's gym log still
  wins when there is one.
- COROS stays signed in. With "Save this COROS account" on Connections (on by default), C-LINK signs in to Training
  Hub again on its own when COROS ends the session. CorosLink's saved login comes over in the move. When it can't
  sign in again, Connections and Error logs say why.
- Beta: in Local mode, each watch sync tops up the watch's GPS satellite data, as CorosLink did (PACE 4, PACE 4 Pro,
  PACE Pro, APEX 4 and PACE 3). The files come from COROS's public server and nothing about you is sent. It hasn't
  been tried on every watch yet; a problem shows under the sync.
- Once C-LINK has your data, CorosLink's folder, app and update cache can go to the Trash: on its own after the move
  in the intro when everything was brought over, and by asking first if you already use C-LINK. Nothing is touched
  while CorosLink is open.

### Fixes
- Coach: replacing a workout on the COROS calendar no longer freezes the app.
- Coach's tools connect again on their own after an MCP server restarts or forgets its session.
- MCP sign-ins no longer drop when two token refreshes happen at once.
- A COROS sign-in no longer disappears without a word: it comes back from the copy on this computer, and a session
  COROS ended still says so after a restart.
- A freeze of the app or its window is written to Error logs with what was running.
- Sign-in files that won't open are kept aside, not written over.

## [0.2.0-clink.11] - 2026-12-01

> **On Windows with 0.2.0-clink.10?** That build can't update itself: it says "The update didn't work" every time.
> Download `CorosLink-Setup-0.2.0-clink.11.exe` below and run it over the top. Your data, sign-ins and paired watch
> stay as they are. From this build on, Windows updates itself again.

### New
- The Dashboard's Today reads your COROS calendar, your plans and your library, not only gym routines. A "Coming up"
  row names the next session, its day and distance, and the week strip shows each day's distance, with its name on
  hover.
- The Dashboard opens at once; COROS's workouts for the next two weeks join it when they arrive.
- Map areas on every watch COROS's Map Manager gives offline maps, not only PACE 4, PACE Pro and APEX 4. A watch that
  can't take them says why, and watches not tried here yet say so.

### Fixes
- Windows: C-LINK can update itself again (0.2.0-clink.10's installer was missing the updater's settings). Every
  release is now checked before it ships: each installer is opened to make sure it can update itself.
- Studio: Send to COROS works with Animation on.
- Studio: one watch-languages choice per face, as in CorosLink, and English is always on.
- Studio: editable exports of faces made for one screen size (Quartz, or a face recovered from a BIN) are no longer
  refused on upload.
- Workout Library: the "From COROS" bar above the title is gone.

## [0.2.0-clink.10] - 2026-11-30

### New
- Plans show each week's time and distance, and the chart above switches between load, time and distance.
- Click a workout in a plan to see its figures and steps, change its name and notes, Edit steps in the workout
  builder (undone in one go), or Ask Coach about that one workout.
- The Windows app and installer are set up to be signed through the SignPath Foundation (test-signed for now).

### Fixes
- Analog hands turn on VERTIX 2 and 2S, APEX 2, PACE 3 and other older watches, instead of showing only at 12, 3, 6
  and 9.
- Month words over a template with only digits draw in the system font, so January no longer reads "0".
- Month words keep one letter size, whether NOV, Nov or November.
- Month pictures numbered 01 to 12 show the right month (September no longer shows August).

## [0.2.0-clink.9] - 2026-11-29

### New
- The Mac icon follows light and dark mode, with the phone app's C; Windows and Linux get the same C on a mint tile.
- Maps show the ground in 3D when you tilt them, with hill shading and a sky.
- Setup can start from your COROS account.
- Leave sample view from any screen, or by pairing a phone.
- Studio lines up and spaces layers by what they draw, not the space around them.
- The side panel's fold button sits beside back and forward.
- The Strength pages have a new look.
- Activity routes can go on Mapbox maps with your own public token: paste it in Settings → Accounts & API → Maps.
- A much smaller download and update: the app no longer carries about 180 MB it never used.
- Studio previews a face at the 800 px master or at your watch's own size (PACE Pro · 416 × 416, say), from the
  watch-face chip beside its name.

### Fixes
- A face sent from Studio matches its preview: in other watch languages the date sits where English's does, and digits
  on smaller watches step where the preview shows them.
- Relative Effort leaves out stops.
- Activity maps show on open map tiles without a Mapbox token.
- The window's top edge no longer has a frosted strip.
- Faces keep a template's background and battery ring on the watch when the template names those pictures with "/".
- Digits drawn from a PNG set (steps and battery on the Tachymeter Chronograph, say) sit on smaller watches where
  Studio shows them, in the export and in the preview, instead of about 10 px low.

## [0.2.0-clink.8] - 2026-11-29

### Connections on one page
- Settings → Connections is one organised page: this computer at the top (Phones, Watch, Reach from anywhere), then
  filters (All, Connected, Needs attention, Not set up) with live counts and a card for each area: Training data,
  Health, Coach AI, AI tools & MCP, Maps, Media, Watch faces and Privacy. Sign-in and key forms open inside their row.

### Maps
- CARTO Basemaps (optional): with a CARTO key, Route Studio offers CARTO Light and CARTO Dark. The key is sealed on
  this computer and never reaches the page.
- Share to phone: a saved route's GPX is offered on your local network for 10 minutes, as a QR code any phone camera
  opens.
- Maps keys (OpenRouteService and CARTO) are in Connections, with Check key, Replace and Remove key.

### Fixes
- Coach on an Android phone opens your conversations and shows answers as Coach writes them (with C-LINK for Android
  1.0.34, older Android builds work too).
- OpenRouteService works again at its new address, and a spent quota no longer reads as a refused key.
- The calendar keeps the day names at the top while you scroll.

## [0.2.0-clink.7] - 2026-11-28

### Take your activities anywhere
- Export on an activity's page saves it as FIT, GPX, TCX, KML or CSV. Export files on Activities puts the activities
  shown, or the ones you picked, into a folder (`YYYY-MM-DD_<name>_<id>`), skipping files already there, with
  progress and Stop. Coach settings can download your latest activity's FIT file.
- A FIT file this computer has is saved as it is. Without one, C-LINK fetches the original from COROS while you're
  signed in there (Connected mode), else it uses its own copy of the recording and says so.
- The CSV has every sample: heart rate, pace, cadence, power, running dynamics and position, with UTC times.
- COROS CSV is COROS's own file, as CorosLink saved it, while you're signed in to COROS.
- The Activities CSV adds calories, average power and the activity's id.

### One look on Windows and Linux
- The window has no title bar, as on a Mac: the page runs to the top edge and the window buttons sit over its corner,
  in its colours. The app menu opens from ≡ at the top of the sidebar.
- New app icons.

### Your watch's files over USB
- When your watch asks to share its drive with a computer, C-LINK asks you (Allow or Don't Allow) and answers it.
  Media and Maps no longer send you to the watch to allow it.

### Fixes
- Coach setup says what each AI needs, with the link to get it.
- Antigravity replaces Gemini CLI for signing in with Google, and stays running between Coach messages.
- Windows: Coach's Antigravity and Claude Code stop cleanly and are found where npm installs them.

## [0.2.0-clink.6] - 2026-11-28

### Your COROS data, no phone needed
- Signed in to COROS on Connections, this computer brings in what COROS recorded: new activities arrive in minutes,
  with their full detail. It checks when the window comes forward and when the Dashboard, Activities or Calendar
  opens.
- Sleep and daily vitals come from COROS MCP once it's connected on Connections.
- Pair a phone later and it picks up the same activities.

### Back up your watch key
- Keep a copy behind a passphrase and bring it back on any computer. CorosLink's backups restore here, and C-LINK's
  restore there.
- Local mode shows the saved key, its ID and the watch that last used it.
- Pair with a backup instead of signing in to COROS.

### A page for every strength workout
- Each set as you did it, and what changed since last time. Click anywhere on a workout's row to open it.
- New bests, and where the weight went. Warm-up sets are marked and kept out of your totals; supersets stay together.

### Phones, sealed end to end
- What your phone and this computer say to each other is sealed, on Wi-Fi and through the tunnel.
- A phone new to this computer waits for your OK when it comes through Reach from anywhere.
- Pairing proves the code without sending its secret. Phones on the current C-LINK Mobile builds still pair as before.

### European Portuguese
- C-LINK now speaks European Portuguese (Português (Portugal)), next to Brazilian Portuguese. Thanks to Filipe Rocha.

### Fixes
- Coach shows when the AI is thinking it through, and stops an agent that keeps looking things up.
- Antigravity: signing in shows each step and can be cancelled, and Coach's tools work with it on Windows.
- Local mode says it plainly: C-LINK on your phone keeps working by syncing with this computer.
- Podcast and audiobook downloads can't reach into your home network.
- Restoring a backup leaves your data as it was when it fails.

## [0.2.0-clink.5] - 2026-11-28

### Coach on your phone, anywhere
- Your paired phone talks to Coach on this computer, in the same conversations: pick one up on whichever screen is
  closer.
- Reach from anywhere, on Connections, keeps Coach working away from home through relay.coroslink.com and a
  Cloudflare tunnel. It's off until you turn it on, and needs a coroslink.com account.
- Phone sync still needs the phone and this computer on the same Wi-Fi. Sync from anywhere comes with the next
  C-LINK Mobile build.
- No phone? The Dashboard, Calendar and Coach work out fitness, load and readiness from your watch's activities.

### A page for every sport you do
- Walking, Hiking, Skiing and Climbing join the others, shown only when you do them: your week, the last four weeks,
  the climb, recent sessions and records.
- Drag the sport tabs into your own order. The hub and Go to follow it.

### Watch Studio, closer to the watch
- The canvas plays a face's animation as the watch will.
- Send to iPhone brings the editable project too.
- Watchmaker runs your own Codex CLI, with all its tools.
- Values, colons and icons in a slot scale as one, and the slot's icons are built at the size the editor shows.
- Studio no longer adds a barometer to a face's selectable slot; a template that has its own keeps it.

### Phones
- A phone you remove on Connections stays removed: it can't come back through Reach from anywhere until you scan a
  new code on this computer.
- Wrong sign-ins from one address no longer lock out your own phone.
- The pairing code closes as soon as the phone pairs, also when the same phone pairs again.
- After restoring a backup, a paired phone reads everything again instead of keeping what the backup replaced.
- On Windows, the pairing code puts Wi-Fi first, and Allow lets phones through Windows Firewall.

### Fixes
- Watch Studio: dragging stays smooth on busy faces.
- Watch Studio: always-on selection boxes sit in the right place on PACE Pro.
- Watch Studio: the barometer's icon can be dragged.
- Always-on digits have clean, solid edges.
- Calendar: the unsaved-changes bar stays at the bottom of the window.
- Checking for updates no longer fails while a new release is still being published.
- Back and forward arrows at the top of the sidebar.
- The old COROS account import is gone from Setup and Connections; it relied on a helper that was removed.

## [0.2.0-clink.4] - 2026-11-27

### What's new
- After an update, a What's new sheet shows the release's new features, each with Try it to open it, then the
  fixes. It shows once per release; Help → What's New… opens it again.

### Your privacy, your call
- A new step in the first-run intro asks about usage counts and crash reports before anything is sent. If you
  already use C-LINK, it shows once on its own after this update.
- Usage counts: one anonymous check-in a day so the developer gets an idea of how many people use C-LINK: a random
  ID, the app version and your OS. Nothing more. It starts on; switch it off right there or in Settings → Privacy.
- Crash reports: when C-LINK crashes, the last hour of its error log, with home folders and keys taken out. Off
  until you turn it on.
- Nothing is sent in Local mode.

### Report a problem
- Help → Report a Problem… opens Settings → Error logs ready to type: send the log and a message straight to the
  developer, with an email if you'd like a reply. You get a reference back.

### Miles, feet and pounds
- Settings has a units choice: metric or imperial. In imperial, every screen shows and takes miles, feet, min/mi,
  mph, yards and pounds: activities and splits, the dashboard, calendar, workout builder, plans, body, strength,
  Coach's cards and Route Studio. Your data stays as it was.
- Swim workouts in imperial start on a 25 yd pool, and the watch shows it in yards.
- A pace typed with "/km" or "/mi" is read in that unit.

### Watch Studio
- Download offers the project ZIP to upload to Community.
- The Download menu opens above the panels instead of under them.
- Text and shapes sit just above the background in Layers, as the watch draws them, and a click on the canvas picks
  the layer in front.
- An "i" on each layer says how that kind of layer works.
- Thin pictures no longer show as a checkered strip.

### Menus
- Popovers are as solid as the drop-down menus, so busy pages don't show through.

## [0.2.0-clink.3] - 2026-11-26

### Languages
- C-LINK now speaks Spanish, German, Brazilian Portuguese and Simplified Chinese, as well as English: every screen,
  menu and message. The first-run intro opens on a language page, and you can change it any time in Settings.
- The intro's headlines fit every language, so nothing runs under the buttons.

### Coach with Claude Code, Gemini CLI or OpenCode on Windows
- Claude Code installed with its own installer (`claude.exe`) is found, and one installed with npm (`claude.cmd`) now
  starts. Before, Check said "Not signed in" and Sign in said "Sign-in took too long" even when you were signed in.
- A folder added to PATH after C-LINK started is found without restarting it. With more than one install, the newest
  is used.
- If C-LINK still can't find the program, type its path under Program and press Check.
- A program that can't start now says so, and Settings → Error logs says why.
- The same fixes apply to Gemini CLI and OpenCode.

### Claude Code sign-in
- Sign in opens Claude Code's sign-in in your browser and no longer times out. Coach switches to Claude Code once
  you're signed in.

### COROS Maps
- Check files (on a map that's on your watch) reads the watch's map files back, compares them with the download and
  replaces any that don't match.
- A copy cut short by unplugging the watch no longer leaves unfinished files on it.

## [0.2.0-clink.2] - 2026-11-26

### Windows and Linux
- C-LINK betas now come for Windows (installer) and Linux (AppImage and deb), not just the Mac. CorosLink 0.1.85
  offers the switch on Windows and Linux too, or download it from this release. After that, the beta updates itself.

### Watch Studio
- Studio now matches CorosLink's editor: config files, the full simulation panel, Duplicate (⌘D), and moving layers
  forward or back (⌥↑ / ⌥↓, add ⇧ to go all the way to the front or back).
- Strokes can use a gradient, opacity and order. Shadows can be duplicated and reordered.
- The Exercise metric's colon has its own settings: show it, colour, size, centring, weight and PNG.
- AM and PM each take their own picture. Template images show their picture, size, file and key, and have a
  Download button.
- Hidden status images, colons, date slashes and AM/PM keep their place and alignment, and stay in the layers list
  with their eye.
- Each live-data part is edited one picture at a time, with its own box, alignment, font size and font.
- The Animation inspector says what the watch will play and dims the frames it skips.
- A face rebuilt for another watch opens on the chart group it had open.
- Delete and lock layers from their rows in the layers list. Live data added from Add can be deleted.
- A field's icon can be dragged separately from its number.
- New side panels: softer filled fields, number fields instead of sliders, a colour chip with a hex value, and an
  inspector you can resize. No more "Experimental" tags.
- The projects list opens faster: it reads short summaries, not every design.

### Fixes
- A workout recorded by the watch and also synced from the phone now shows up once, with the details from its FIT
  file.
- Dropdowns are no longer see-through.
- The macOS keychain password prompt no longer comes back on every launch. C-LINK asks for CorosLink's saved
  keychain item at most once, even if you say no.

## [0.2.0-clink.1] - 2026-11-25

- First C-LINK beta: the new CorosLink, rebuilt from scratch. It is a local app: your data stays on this computer
  and the C-LINK phone app syncs straight to it. There is no account and no cloud.
- Reaches the watch over Bluetooth through a new engine (clink-ble).
- On first launch it offers to bring over your CorosLink data. It only copies, so CorosLink's data stays where it
  was.
- Updates itself from this beta track. Mac only for now. Windows and Linux stay on CorosLink 0.1.x.
