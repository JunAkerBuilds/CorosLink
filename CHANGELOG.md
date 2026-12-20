# Changelog

All notable changes to CorosLink are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Vietnamese.** Choose Tiếng Việt in Settings → App language. A Vietnamese system picks it on first launch; menus, file dialogs and macOS permission prompts are translated too. Dates and numbers use the vi-VN format.

## [0.1.86] - 2026-12-15

### Changed

- **CorosLink is now C-LINK.** On macOS, Windows and Linux this update moves CorosLink to the new C-LINK desktop app (beta). C-LINK downloads like an update and installs when you restart, replacing CorosLink and bringing over your watch, plans, Coach chats and settings (CorosLink's data is kept as a copy). It comes even with automatic checks or downloads switched off, and also to computers that chose **Not now** or **Stay on CorosLink** before. A one-time notice says so at launch.

### Fixed

- **Send to COROS with Animation on.** A face with an animation no longer fails with "A layout override key or value is not valid config syntax": the list of frame delays may now be as long as 44 frames need.

- **Workouts saved to COROS match Training Hub's own.** Fixed climbing grades were saved one grade too hard (COROS counts them from 0), and the UIAA and Font grade lists now match COROS's (UIAA has IV+, V+ and VI-; Font has no 4+). A climb that doesn't count routes, and any step that waits for your heart rate to drop, now carries no target, as in COROS, and a climb can go without a grade ("Not set"). Swims are saved in COROS's own 25 m, 50 m, 25 yd and 33⅓ m/yd pools. HYROX follows COROS: sandbag lunges can count reps, push-ups, lunges in place and functional fitness are stations, runs can't count reps or carry power, effort pace, speed or weight (RPE they can), warm-ups, rests and cool-downs carry no target, and a station is recognised from COROS's own code. Strength sets can have no rest. New steps carry COROS's own step names and codes, and heart rate, pace, power, weight and percentage targets keep to COROS's limits.

- **Faces with a battery choice added in Studio build again.** A face whose middle slot got a battery choice it didn't come with (as C-LINK desktop's Studio adds) was refused at export with "The template's config does not define: control_battery_icon_pos." The battery's position, and the colon Studio gives a sunrise, sunset or exercise time it adds, may now be added to a template that lacks them. This also lets the C-LINK phone apps add such faces from the gallery.

- **Portuguese reads as European Portuguese in the newest screens.** The C-LINK offer, the list of unsaved work shown before restarting to update, and Studio's animation controls had Brazilian forms. They now say *ecrã*, *definição* and *fotograma*, and quote names in «guillemets». (#183)

### Security

- **Dependency updates for known vulnerabilities.** cross-spawn 7.1.2 (used to start Coach's tool servers and the build scripts), and for the build tools tar 8 (electron-builder, and node-gyp 13.2, the first node-gyp that extracts with tar 8) and minimatch 11.0.12. This clears the 27 advisories OSV-Scanner reported against `package-lock.json`. semver 7.8.6 in the app updater and the installer builder clears one more (GHSA-rfgr-cjwv-66j6).

## [0.1.85] - 2026-11-26

### Added

- **The C-LINK beta on Windows and Linux.** CorosLink on Windows and Linux now offers the new C-LINK desktop app too, the same way it does on a Mac: once at launch, and any time from **Updates → Try the new C-LINK (beta)**. **Switch to C-LINK** downloads it like an update and installs it when you restart, replacing CorosLink and bringing over your watch, plans, Coach chats and settings (CorosLink's data is kept as a copy). **Not now** is remembered, and **Stay on CorosLink** goes back to normal CorosLink updates until C-LINK has installed. Nothing changes unless you choose it.

## [0.1.84] - 2026-11-25

### Added

- **Try the new C-LINK desktop app (beta, macOS).** C-LINK is the rebuilt CorosLink. On a Mac, CorosLink now offers it once at launch: **Switch to C-LINK** moves this Mac to the C-LINK beta, which downloads like an update and installs when you restart, replacing CorosLink and bringing over your watch, plans, Coach chats and settings (CorosLink's data is kept as a copy). **Not now** is remembered and the offer won't open by itself again. You can still switch any time from **Updates → Try the new C-LINK (beta)**, and **Stay on CorosLink** there goes back to normal CorosLink updates until C-LINK has installed. Nothing changes unless you choose it; Windows and Linux keep getting CorosLink updates.
- **VERTIX 4 (W706).** CorosLink recognizes the VERTIX 4 over Bluetooth and USB, shows it on the dashboard, and Studio builds and converts faces for its 466 × 466 AMOLED screen (the same faces as the PACE 4 Pro), lists COROS's VERTIX 4 templates even when signed out, and community faces check VERTIX 4 compatibility. Local sync, satellite data and per-area maps stay off until its firmware has been checked. Not yet tried on a watch.

### Fixed

- **Training Hub's Recovery ring.** In Local-Only Mode, "Recovered" no longer spills out of the ring; the word is set smaller than a figure so it fits in every language.

## [0.1.83] - 2026-11-23

### Fixed

- **Overview no longer leaves a blank window on some Macs.** Since 0.1.79, some older Macs (an iMac whose graphics card Electron 45 can't use for 3D) opened CorosLink to an empty window whenever the Overview was the start page, because the training globe couldn't start and took the whole app down with it. The Overview now loads normally there and the globe card says it can't be shown on this device. If any page fails to show, the rest of the app keeps working and that page offers **Try again**.
- **Strength weights from COROS Training Hub.** COROS stores a strength exercise's weight in grams. Workouts made in Training Hub opened in CorosLink as "45000 kg" and couldn't be saved, and weights CorosLink saved reached COROS a thousand times too light (45 kg became 45 g). CorosLink now reads and writes grams. Workouts saved by older versions still open with the weight you entered; change the weight once to correct it on COROS and the watch. (#176)
- **COROS Maps loads again.** COROS changed its map website, and the COROS Maps tab stopped with "COROS map service request failed (404)".
- **Send to COROS works for faces made on the phone.** A face from the C-LINK phone app (a remix of a gallery face, say) carries only its own watch's layout. Studio could edit it, but **Send to COROS** and **Export** on a PACE 4 stopped with "requires 390×390 and 800×800 exports". Studio now builds such a face from its own layout for every action, as Convert already did, and adds the 800 px master the watch needs.

## [0.1.82] - 2026-11-21

### Added

- **Pick the map version in COROS Maps.** COROS makes region maps in generations: v6 for PACE 4 Pro and DURA 2 SOLAR, v5 for APEX 4, PACE 4, NOMAD and PACE Pro, and v4 for older watches. The COROS Maps tab now has a **Map version** picker. **Match my watch** uses the version for your watch, and you can choose another one, such as v6 Landscape on a NOMAD. A note tells you when the version you chose isn't the one COROS lists for your watch.
- **Download maps with the watch unplugged.** CorosLink remembers your watch's map version, so you can download a whole region without the watch connected and plug it in only to copy the map over.
- **Rotate the battery icon in Studio.** The battery icon has a new **Rotation** setting that turns it 90°, 180° or 270°, with the same result in the preview and on the watch. Your own imported battery art rotates too.

### Fixed

- **Large region maps no longer start over.** Region maps can be many gigabytes. If a download failed, was cancelled or the app was closed, it used to restart from zero. It now continues where it stopped, and starts fresh only if COROS has changed the file since.
- **Battery "%" in your font.** The "%" after the battery level now uses the font you chose for the digits, both in the preview and on the watch. It used to keep the template's own "%".
- **Plan workouts on the right day.** Some COROS plans, such as plans added from the COROS library, could show a workout on the wrong day in the calendar, for example a ride on a strength day. Workouts now match their own day. (#175)

## [0.1.81] - 2026-11-20

### Added

- **Cancel finding or connecting to a watch.** The watch menu now shows **Cancel** beside the button while CorosLink is finding your watch or connecting to it, and in place of Disconnect while the watch is still being signed in to. Cancelling stops the attempt right away instead of waiting about a minute for it to give up, and shows no error.

### Fixed

- **Watch sign-in for Asia-Pacific accounts.** Accounts from India, Singapore and the rest of Asia-Pacific live on COROS's Singapore server, which CorosLink didn't know about. Signing in on another server could still work, but it handed back a different watch key, so the watch said the key was wrong even with the right account. The account region list now has **Asia-Pacific (India, Singapore, …)**, it is picked for you in those countries, "China / Asia-Pacific" is now just **China**, and **Check watch key** also asks the Singapore server.

## [0.1.80] - 2026-11-18

### Added

- **Choose how hard Coach thinks.** A new effort control next to the model picker opens a slider with the levels the selected model offers, such as Low, Medium, High, Extra high and Max. The reset button returns to the model's default. It works with ChatGPT, Claude Code and OpenCode, shows only for models that have effort levels, and remembers your choice for each provider. (#173)
- **Official images for data fields in Studio.** A data field that shows a picture, such as the sedentary reminder, has a new **Official sprites** or **Official image** button. It opens the library of COROS's own artwork for that field, and the frames you pick fill the field's states in order.
- **A default sedentary reminder.** The sedentary reminder had no artwork of its own, so it showed nothing until you added some. It now draws a ring that fills as you sit, a full ring with "!" when it is time to move, and a dimmed ring when the reminder is off.
- **Animated faces keep moving on the website.** A face with an animation, such as NANJING MARATHON or one made with the Animation layer, now sends its frames with the editable copy you publish. Before, the website only got a still picture with the first frame in it.

### Fixed

- **Any valid PNG opens as artwork.** Some PNGs, such as 16-bit or interlaced ones, failed with "That image could not be opened" although they were fine. They now open.
- **Imported artwork keeps its shape.** Battery art imported in a different shape from the template's own, such as a wide bar into a tall frame, was stretched to fit on the canvas and on the watch. It now keeps its proportions. Battery icons in control slots and imported data-field images are centered in their frame instead of stretched.

## [0.1.79] - 2026-11-18

### Added

- **Animated watch faces in Studio.** Official faces with a moving figure, such as NANJING MARATHON's running duck, keep it when you open them in Studio; before, it disappeared. The new **Animation** layer (in **Add**) plays a sequence of frames on your face: drag it into place, set how long each frame shows, and replace or delete frames. It plays on PACE 4 and PACE Pro.
- **Animations on memory-in-pixel watches.** PACE 3, NOMAD, APEX 4, APEX 2 and APEX 2 Pro play them too, in the watch's own colors. These watches hold at most 64 KB of animation, so Studio first trims the empty margin around the frames and, if that isn't enough, leaves out evenly spaced frames while keeping the loop the same length. VERTIX 2, VERTIX 2S, VERTIX, PACE 2 and APEX Pro don't play animations.
- **See what your watch will play.** Studio's preview plays the animation as the target watch will: its colors, the frames it keeps, and nothing on a watch without animation. Frames the watch leaves out are dimmed in the frame strip, and a note under the preview says when it plays fewer frames or none.
- **Watchmaker makes animations.** Ask Watchmaker to add an animation to a face, or to change the frames, timing or position of one it already has.

### Changed

- **macOS 13 or later.** Electron 45 doesn't run on macOS 12. Macs on macOS 12 stay on the current version instead of auto-updating to one they can't open.
- **Smaller install.** The database library now ships only the files your computer needs, about 8 MB less on disk.
- **Smaller face files.** Images that are pixel-for-pixel the same are now stored once in the file sent to the watch. Studio gives each time digit its own copy of the 0–9 set, so a face like Nixie Circuit went from 573 KB to 438 KB with no change to how it looks.
- **Smaller face projects.** Studio writes a separate folder for every time digit, weekday language and always-on copy, even when the pictures are identical. Exported projects now keep one copy and point every use at it. Nixie Circuit's project went from 866 to 716 files (7.98 to 5.86 MB), with the same file sent to the watch.

### Fixed

- **One picture used two ways on a face.** A PNG used both as the background and as an icon, or as a memory-in-pixel always-on background over a different background color, reused the first version the compiler made, so it could show at the wrong size or with the wrong edge color. Each use now gets its own, and copies of the same picture are recognized before they are converted, so faces also compile faster.
- **Temperature alignment with °C turned off.** A hidden degree sign was still sent as an invisible full-width image, and the watch counted it when aligning the reading, so a right-aligned temperature sat about a digit to the left of where Studio showed it. Hidden degree and minus signs now take no space. Minimum and maximum temperature get the same fix.
- **Minus sign on negative elevation.** A negative sign added in Studio was exported as a bare bar, and the watch drew it at the top of the elevation number instead of in line with it. It is now exported at the height of the elevation digits with the bar in the middle, like COROS's own minus images.

### Security

- **Electron 45.** CorosLink moves from Electron 42, which no longer gets security fixes, to Electron 45.3.4.

## [0.1.78] - 2026-11-16

### Added

- **Split podcast episodes for the watch.** In Apple Podcasts, the new scissors button next to an episode downloads it and splits it into short mono parts, like an audiobook. It then appears in Audiobooks, ready to send. A long episode no longer starts over from the beginning after every sync. (#167)
- **Continue from the part you're on.** Open a book's parts and choose **I'm here** on the part you're listening to: the parts before it come off the watch and aren't sent again, and the next book or episode you send plays after it. With nothing on the watch, **Start here** picks where the next send starts. (#167)
- **Pick a MIP face's theme color in Studio.** On PACE 3, APEX 2, APEX 4, NOMAD, VERTIX 2 and other memory-in-pixel watches, the watch redraws a face's red parts in its **Theme Color**. Studio's preview now shows them that way, and **This face** has a **Watch theme color** picker with the watch's 14 colors to choose the one the face starts with; you can still change it on the watch.
- **Eject the watch from Media.** When everything is copied, the guide offers **Eject**, so you can unplug without macOS or Windows warning about an improper removal. It also says what to expect after unplugging: about a minute of loading on the watch, and Music appears once headphones are connected. (#167)

### Changed

- **Send watch faces in Local-Only Mode.** Watch Faces and Studio can now send a face to COROS, and make its share link, while Local-Only Mode is on. A face is a design you choose to send, not activity or health data. Workouts, plans, schedules, gear and activity imports are still kept off COROS, and Settings → Privacy now says watch faces are the exception.
- **Audiobook parts end at a pause.** Equal-length parts now end at a pause in the speech near each mark, not mid-word. Finding the pauses adds one quick pass before converting. (#167)
- **Part names start with the part number** (`012 Dune.mp3` instead of `Dune 012.mp3`), because long names scroll on the watch and the number is what tells you where you are. Books you already converted keep their names. (#167)
- **Parts are at least 3 minutes long.** The watch adds about 3 seconds of silence between tracks, so shorter parts wasted listening time. (#167)
- **Clearer watch notes.** Audiobooks no longer claim the watch forgets your place inside a track: it remembers it until the watch restarts or is plugged in. The watch menu explains that the COROS app's USB approval can't arrive while CorosLink is connected over Bluetooth, and the guide suggests another port or dock when the watch charges but doesn't show up. (#167)
- **Watch faces over 10 MB export at about 8 MB.** Export ZIP, export for every watch, Send to iPhone, AirDrop and Publish now shrink a face over 10 MB toward 8 MB. Every image is first compressed without changing a pixel. Then, only as far as needed, images are reduced to 256 colors, starting with ones the watch never draws: the 800 px master and the layout previews. The watch already shows images that way (except with the experimental full-color option), so the face looks the same; the face-picker thumbnail and memory-in-pixel backgrounds change only as a last resort. Studio says how much smaller the export got. Faces compiled or installed over Bluetooth still use every pixel as built.

### Fixed

- **Restarting to update no longer loses unsaved work.** If a Studio watch face, training plan, workout, calendar event, watch setting or Coach instructions has unsaved changes, **Restart to update** first lists them and offers **Save and restart**, **Restart without saving** or **Cancel**. Save and restart saves each one and restarts only once everything is saved; if something can't be saved, CorosLink stays open and says which one. This also covers an update that installs by itself once its download finishes. Before, the app closed right away on every platform and those edits were lost. The prompt appears from the next update on: the version you're updating from does the restart, so installing this one still closes right away.
- **Official MIP faces keep their accent color in Studio.** Opening TWILIGHT, NOMAD or NIGHT CLIMBER for a MIP watch showed their accents in red, and the copy you sent started in red too. Studio now keeps the face's own theme color (yellow for TWILIGHT). Copies opened before this update stay red until you pick the color under **Watch theme color**, or open the face again.
- **`.MP3` files play on the watch.** The watch never plays a file whose name ends in capital `.MP3`. CorosLink now always copies with a lowercase `.mp3`, and the On watch list flags any other `.MP3` file with a one-click rename. (#167)
- **Portuguese reads as European Portuguese again.** Strings added since 0.1.57 had picked up Brazilian words and spellings, such as *Telas*, *Controles*, *Baixar* and *atividade*. They now match the rest of the translation (*Ecrãs*, *Controlos*, *Transferir*, *actividade*). COROS's predictions read *A COROS prevê*, weekdays are lowercase in running text, and the buttons that open the in-app Training Hub say *Centro de treino*, as in the sidebar. (#172)

### Security

- **Coach's local tool servers use Hono 4.13.16 and @hono/node-server 2.1.6.** These fix a run of advisories: middleware that some routes or mounted paths could skip, a backslash in a path read as a folder separator, form validation skipped for some uploads, and a dropped connection during a WebSocket upgrade crashing the server. The servers only listen on this computer, but now ship the fixed versions.

## [0.1.77] - 2026-11-11

### Added

- **Attach FIT files in Coach.** Drop or attach a `.fit` activity file from any watch or app, and your AI Coach reads the whole activity: its summary, laps, the watch's training analysis, and every recorded second of pace, heart rate, cadence, power, altitude and running dynamics. Long activities are averaged over a few seconds per row so the whole session still fits. Use it when you want a second-by-second look at pace against heart rate, or for an activity that isn't in your COROS account. Clicking the file in the conversation shows it in Finder or Explorer. (#171)
- **DeepSeek, Qwen and Xiaomi MiMo in Coach.** Coach settings → Local model now has one-click Hosted APIs buttons that fill in the server and a default model for DeepSeek, Qwen (International or China) and Xiaomi MiMo, with a link to get that provider's API key. Paste the key, test, and save. (#157)

### Fixed

- **OpenCode starts on Windows.** With OpenCode installed through npm, Coach picked a file Windows can't run and OpenCode never started. It now starts the right one. With OpenCode 1.x, Coach answers start sooner, and stopping a reply while it is starting no longer shortens the model list.
- **Repeated workout steps count their rounds.** In a workout that repeats a single step, such as 4 × 100 m strides, every lap was labelled round 1. Laps now read 1/4, 2/4 and so on, and a round you closed as two laps stays one round.
- **Wind direction arrows point the way the wind blows.** Studio's wind arrows now point downwind, so a north wind shows ↓, in eight 45° steps like the watch. Before, a north wind showed ↑ and other directions were off.
- **Selectable date on official faces.** On official faces such as MAX that offer the date (day over weekday) as a selectable choice, Studio lists it as a Date choice, previews it like the watch and removes it cleanly when you turn it off.
- **Convert keeps seconds on templates without them.** Converting a face with seconds onto a template that has no seconds digits, such as the blank one used without a COROS sign-in, no longer fails with "The template's config does not define: time_second_*".
- **Lighter watch checks in Media.** The "Put it on your watch" guide checks for the watch only while it is open and on screen, and on Windows it checks the USB bus less often.

## [0.1.76] - 2026-11-09

### Added

- **OpenCode as a Coach provider (beta).** Pick OpenCode in the Coach's provider menu to coach with the [OpenCode](https://opencode.ai) installed on this computer and any model from the providers you connected in it, including local ones. It works with OpenCode 1.x and 2.x. OpenCode gets the same Coach tools as the other providers, and its own file, shell and web tools stay off. CorosLink never reads your OpenCode credentials, and on OpenCode 2.x each Coach conversation is removed from OpenCode's own history once it is answered or stopped. If OpenCode has no provider yet, run `opencode auth login` in a terminal, then choose Check again. Web lookups such as Find race with AI are not available with OpenCode.
- **Your workout steps in swims and runs.** For a pool swim, run or walk synced from your watch and done as a workout on it, the activity names the workout above its laps, says whether it came from your training calendar, and shows what its steps add up to, such as "Planned 350 m + 1:00". Each interval, lap and rest is labelled with its step, its round in a repeat and its target, such as "Freestyle · Warm-up 2/4 · Target 25 m", and a run's laps add the pace or heart-rate range the step asked for. Your AI Coach sees them too.
- **More of what your watch records.** Each rest in a swim or workout run shows how far your heart rate dropped, and rests your watch detected on its own say Auto rest. Every run and walk shows the training load each lap added, and your AI Coach also gets each swim interval's load. Runs, walks and swims you already synced pick all this up the next time CorosLink starts.
- **A "Put it on your watch" guide in Media.** Three steps under the Media tabs take you from choosing something to play, through connecting the watch, to sending everything new in one tap, with progress and a clear finish. When the watch is plugged in but its storage is still locked, the guide and the watch menu tell you to approve the connection in the COROS app on your phone.
- **Convert faces made in the COROS app.** A face from the COROS app's own editor carries only its watch's layout, so Convert stopped with "This source has no 800px master layout". It now converts to another watch like any other face. Such a face also builds for its own watch where that watch needs more layouts, such as PACE 4.
- **Chart page tips and a resizable Layers panel in Studio.** Hover a chart page to see its name, what its glyph means and any notes. A layer's page badge, such as "Not on Sun, Moon", explains itself on hover. On wide windows, drag the right edge of Layers to resize it and double-click to reset.
- **Check watch key.** When a watch refuses CorosLink's key, **Connection details** shows the key ID the watch reported, and **Check watch key** compares it with every key COROS holds for your account on its China, US and EU servers. It gives you a text report to attach to an issue, with key IDs and masked account IDs only, never an email, token or key.

### Fixed

- **Coach reads your workouts more accurately.** Planned step durations, repetition targets and swim pace ranges (per 100 m or 100 yd) now come through with the right values, activity totals use moving time, and sessions near midnight land on the right day. Coach also sees your activity notes, training effect, running dynamics and strength sets with their rest and RPE, and it is told when a value is unavailable instead of reading it as zero.
- **Coach knows what a swim stroke is.** A COROS watch counts one stroke per full cycle of the arm wearing it, so its stroke rate is about half of figures that count both arms. Coach is now told this and no longer reads a normal freestyle or backstroke rate as low.
- **Activity details load through COROS's random errors.** Since 6 November COROS's server answers some activity detail requests with a "Service exceptions" error that succeeds moments later. CorosLink now retries before reporting a failure.
- **Always-on and AM/PM survive Convert.** Converting a face whose always-on screen exists only at its watch's size no longer leaves that screen blank or its time at half size, and AM/PM that a template declares only at the watch's size is kept.
- **Studio warns when a template hides the Time colon.** On COROS's stacked-clock templates, with the minutes under the hours, the watch never draws the template's colon, though the preview showed it. The Time colon inspector now says so and offers **Use Colon instead**.
- **Swim workouts show every interval and length.** A pool swim done as a workout on the watch now lists each step as its own interval, with the rests between them, and keeps every drill length. Before, most intervals were missing and the lengths that were left were squeezed into one interval. A drill is never marked as the fastest interval, since its lengths are marked by hand.
- **Open-water swims list every lap.** A swim with both automatic laps and laps you marked with the lap button now shows all of them, so some open-water swims gain laps.
- **No made-up pace on steps without distance.** Rests and timed drills on the spot no longer show a pace or best pace copied from the lap before. Swims you already synced get these fixes the next time CorosLink starts.
- **Official memory-in-pixel faces keep their thin lines.** Exporting a face such as MONO no longer redraws its background: while you leave the background as it is, the watch gets the face's own picture, so its dividers come out as solid and as wide as on the original. Rebuild and send the face again to get the fix.

## [0.1.75] - 2026-11-06

### Added

- **Separate °C and °F labels for the current temperature.** In Studio, select the temperature, open Units, and choose Celsius (°C) or Fahrenheit (°F) to give each its own label. The watch shows the one that matches its setting. Faces with a plain ° stay as they are.
- **Watchmaker checks below-zero and Fahrenheit readings.** It now keeps a minus sign on temperatures and uses a plain ° or both °C and °F, and Studio's validation warns when a minus or unit is missing or a single label would be wrong in the other unit.
- **A redesigned Watch Face Studio editor.** Properties sit in one sidebar panel, grouped by what you use them for. An **Add** picker gathers everything you can put on the face, and a strip at the top of the stage holds the face's screens and chart pages. **Face colors** shows every color the face uses and recolors all the parts that share one.
- **Google Fonts in Studio.** The font picker has a Google Fonts tab with families picked for big digits, and it can load any other Google family by name. A template font such as "RobotoBold" that this computer lacks gets a one-click switch to Google's Roboto at that weight, italic included.
- **Chart pages as screens of the face.** Add a chart a page at a time, see pages in the order Back steps through them, and give fields that change with the page their own value per page. Pages that only show a graph now open in Studio.
- **Minimum and maximum temperature as one layer**, moved and styled together.
- **Change digits** sheet with a reading preview, a cleaner PNG set source and ⓘ tips. You can also replace the AM and PM pictures.
- **Strokes, SWOLF and lengths for your swims.** Swims synced from your watch now show the stroke, stroke count, SWOLF and stroke rate of every interval, with your rests in between and your fastest marked. **Lengths**, next to **Intervals**, lists each length of a pool swim. A **Swim** card adds pool length, strokes, average and best SWOLF, best pace, stroke rate, distance per stroke and water temperature. Pace is per 100 m, **Swim time** leaves out your rests, and the chart can show your stroke rate and the water temperature. A pool's distances read in its own unit, metres or yards. Coach reads all of it too, interval by interval and length by length. Exported FIT files include the lengths, strokes, stroke types, SWOLF and pool length.

### Fixed

- **AM/PM on more templates.** Studio now offers the AM/PM indicator on templates that support it but ship no AM/PM pictures, such as the one behind Nixie Circuit, and draws the labels in your chosen font.
- **Barometer charts draw on the watch.** CorosLink now sends hourly pressure, including the past six hours, in the weather format COROS's own app uses, so barometer chart pages show their bars.
- **Hiding or deleting the Chart takes its pages off the watch.** That includes the pages the template declares on its own. Pages you set to keep with nothing visible stay. Put back brings the chart and those pages back.
- **Update checks cope with GitHub being busy.** When GitHub is overloaded, CorosLink now shows a short message instead of a raw server response, and tries an automatic check again after a minute and after five minutes.
- **Antigravity failures appear in the error report.** When a Coach answer, connection check or web lookup through Antigravity fails, Settings → Error logs now lists it with the steps it reached, how long each took, whether the tools were reached, and the last lines Antigravity logged, so a report shows where it stopped.
- **Swims no longer show strokes as climb.** A swim's stroke count was listed as elevation gain, and its laps could mix up lengths, intervals and rests. Swims you already synced are corrected the next time CorosLink starts.

## [0.1.74] - 2026-11-05

### Added

- **Find a race with AI.** When you add or edit an upcoming race, type its name or paste its website and choose
  Find with AI. Your Coach's AI provider searches the web for the date, distance, start time, bib pickup and
  registration deadline, then fills them in with a mark on each and links to its sources. Your goal, bib, wave and
  entry status are never touched, Undo takes it all back, and nothing is saved until you add the race. Local models
  can't search the web.
- **Negative sign in Studio.** The watch uses this image to draw -- when Sleep Score or Stress is unavailable, so a face without one shows nothing for them. On such a face, Add now offers Negative sign, drawn as a dash in your digit color and sized for the face.

### Changed

- **Settings is easier to find your way around.** Instead of one long page, Settings has a rail of panes grouped as General, Watch, Connections and Your data, with About at the bottom. Search settings finds a pane by its name, the settings on it (watch settings included) or its translation. External AI has its own pane instead of sitting inside Accounts, and Storage opens beside the rail instead of on a separate page.
- **A clearer race form.** Upcoming races now open with a live preview of the countdown, goal pace and calendar
  dates. Distance, priority and status are one click, the details most people add later fold away, and Add race
  stays in view. An upcoming race starts with no date or distance, so it can't be saved on today's 5K by accident,
  and clicking outside the form no longer discards what you typed.
- **Activities show more of each workout.** The list adds sport filter counts and summary bars. In an activity, the route is colored by pace when pace and GPS data exist, zones, training effect and heart-rate recovery share one row, and laps get their type and pace bars. Selecting a lap highlights it on the chart, map and elevation profile.
- **Records point at your next PR.** Records shows the next PR in reach, marks new and in-reach distances on the ladder, and tells each distance's story with its best-time history.
- **Races opens on your next race.** A hero shows a live countdown, goal against predicted time and readiness from your recent runs. Past races become plaques with a distance filter, and two races compare side by side in a table.
- **A redesigned Training Library.** Workouts open under a new header with up next, this week, a crowd favourite and your sport mix. Each tile draws the session's intensity, and the reader adds a session profile, which plan uses the workout and a this-week day strip for scheduling.
- **Plans are easier to read at a glance.** Plan tiles show the goal, phase-colored weekly bars, weeks, sessions, peak load and whether the plan is on your calendar. Build me a plan starts from a goal and opens the generator already filled in.
- **Create workout is a full page.** The library's builder has sport tiles and a side rail with duration, distance, steps and live checks such as a missing warm-up. On wide windows, a strength step shows its movement preview beside the prescription. The calendar's Add to calendar builder keeps its layout.
- **A new plan editor.** Plans are edited on a week board with a library rail, a phase ribbon and a status bar. Errors that block saving are listed ahead of warnings, and generated and Coach plans can be saved without an edit first and ask before being discarded.
- **Clearer wording** for gaps and predictions in Records and Races.

### Fixed

- **Week actions no longer lose workouts in training plans.** Insert recovery week deleted the workouts in the week it followed; it now adds an empty week labelled Recovery, even inside a longer phase. Delete week removed items in the holding area and left later phases out of range, which blocked saving. Duplicate week no longer copies the holding area.
- **A failed plan save stays marked unsaved**, so it no longer looks saved when it wasn't.
- **Workout paces no longer read 8:60.** A pace target that rounds up to the next minute now shows 9:00 in the Training Library and the workout editor. Sleep durations get the same fix, so a night can't read 7h 60m.
- **Workouts no longer reopens Create workout.** Coming back to the tab after New workout or Up next leaves you on your workouts.
- **Smoother idle Training Hub and Library.** Their new looping animations no longer add work on every frame, and the Records fire pauses once it scrolls off-screen.

## [0.1.73] - 2026-11-03

### Added

- **German.** Choose Deutsch in Settings → App language. Every German system locale, Austria and Switzerland included, picks it on first launch; menus, file dialogs and macOS permission prompts are translated too.
- **Registration and race-day details for upcoming races.** An upcoming race now keeps its registration status (Considering, Registered, Waitlisted, Deferred), the registration deadline, the race website, start time, wave or corral, bib number, and bib pickup day, hours and location. Up next shows them on each race, with a reminder while registration is still open and you haven't entered. Upcoming races can now be edited (the pencil on each card), so you can mark a race Registered or add your bib once you have it. The Coach sees these details when it lists your races.
- **Choose which services appear in Media** ([#164](https://github.com/JunAkerBuilds/CorosLink/issues/164)). Right-click the Media tabs to hide a service you don't use, or turn services on and off in Settings → Sidebar → Media services. Library always stays. Nothing is removed, and a hidden service still opens from Settings → Accounts.
- **Races on the Calendar.** Race day, bib pickup and the registration deadline (until you're registered) appear on their days in Month, Week and List. Click one to open Races.
- **The Coach works with Hevy.** With Hevy connected in Strength (your Hevy Pro API key), the Coach reads your Hevy exercise library, routines and folders, recent workouts with every set and RPE, each lift's logged history with estimated one-rep max, and your body measurements, all live from Hevy. It can build a new routine or progress an existing one from the loads you actually lifted, and add a custom exercise the library lacks; each change appears as a card showing what changes and is saved only when you click Save to Hevy. A routine edited in Hevy after the Coach read it isn't overwritten. Hevy's API can't log or delete workouts, delete routines or move a routine between folders, so the Coach doesn't. Hevy's own MCP server only accepts apps Hevy has approved (ChatGPT for now), so CorosLink uses the public API.
- **Studio opens in Simple mode.** A Simple | Advanced switch in Studio's top bar (remembered) keeps the editor to what is on the face: color, font, size and position. Template parts that are switched off collect in a collapsed "Not on the face" section, and PNG digit fitting, the PNG font importer, Edges, the Project tab and the preview-size picker move to Advanced. Labels use plain names in both modes (Color, Spacing, Colon, Date slash, Data chosen on watch, Temperature (weather)…), and Send's checks name layers in sentences with a Show me button that selects the layer.
- **A walkthrough of Studio.** The first time you open Studio, an eight-step tour points out the face, Layers, Add, Properties, the preview controls, Simple and Advanced, and Save and Send to COROS. Arrow keys move between steps, and the editor can't be changed by accident while it's open. Replay it any time from the ? button in Studio's top bar.
- **Import your own MP3s into the Library.** Media → Library's Local cache has an Import MP3s button and accepts files dragged onto it. MP3s you copy into the download folder by hand are listed on the next refresh too.
- **Template chart pages in Studio.** Pages a template keeps on the watch without a graph (such as SIMPLE's Sun and daily pages) now appear as Chart rows under Chart pages, even when the Chart layer was deleted, and can be hidden, removed or put back. Before, the watch kept paging through pages Studio never showed.
- **Bluetooth and Do Not Disturb as one layer each.** Each indicator is one row under Indicators, with On, Off and Airplane or Sleep tabs to preview, edit, show or add each state. The preview draws one state at a time instead of stacking them, and the row's eye, Delete and restore apply to every state.

### Changed

- **Plainer Simulation sections in Studio** ([#161](https://github.com/JunAkerBuilds/CorosLink/issues/161)). Sample values are grouped as Date & time, Weather, Training metrics and Device, so sun, moon, tide and barometer read as weather.
- **Send to COROS says phone** ([#160](https://github.com/JunAkerBuilds/CorosLink/issues/160)). The QR dialog works with Android too, so it no longer says iPhone.
- **Studio's top bar fits narrow windows.** Below 1000 px wide Save, Download and Convert become icons, and below 820 px Projects does too; their names stay as tooltips.
- **Watchmaker keeps digit edges smooth.** It no longer turns on hard edges for small digits unless you ask, and it knows how to add a weekday, month and day.

### Fixed

- **Min or max alone shows on the watch.** PACE Pro firmware draws minimum and maximum only when both exist, so a face with just one drew nothing; Studio now adds the missing one invisibly when it sends the face. Faces with no chart pages keep their min/max in the preview, as on the watch.
- **Graph-less chart layers.** Templates whose chart readouts have no graph (such as SIMPLE) open with a normal Chart layer, graph off, so the preview keeps their weather block.
- **Dates without a leading zero.** Studio's preview shows the 2nd as "2", as the watch does, instead of "02".
- **Watch sign-in errors are translated** ([#162](https://github.com/JunAkerBuilds/CorosLink/issues/162)). When the watch refuses CorosLink's key, the reason now appears in your app language, not just the heading.
- **Faces shared from the COROS app keep their photo.** A face with a background photo picked in the COROS app opened in Studio with an empty background, because COROS stores that photo in its own file and leaves the face's usual background blank. Studio now opens it with the photo, sending or downloading the face puts the photo on the watch, and Convert to another watch works and keeps the photo (it used to stop with "contains compiled device data").

## [0.1.72] - 2026-11-01

### Added

- **Your own MP3s in the watch's NetEase player, over Wi-Fi.** In Media → Library, choose NetEase playlist as the Wi-Fi destination, then open or create a playlist under On watch and add songs from your library; they play from that playlist in the watch's NetEase player. CorosLink transfers only your files and doesn't connect to NetEase or its catalogue. The watch looks up each song's address over HTTPS through the CorosLink relay, then downloads the MP3 straight from the computer, with settings backup, cancellation and restoration as for Podcasts. Verified on a PACE Pro (3.2008.0): a song downloaded into a NetEase playlist and played.
- **Show NetEase in the watch's Toolbox.** NetEase playlists are only reachable from the watch's Toolbox, which hides NetEase outside its region. Choosing the NetEase destination checks the Toolbox (read-only), and Show NetEase on watch turns on the watch's NetEase feature switch so the watch adds it. The COROS app may remove it again when it syncs.
- **Add upcoming races yourself.** Races → Add race now has a Past race / Upcoming race switch. An upcoming race needs only a name, date and distance; goal time, priority (A/B/C), location and notes are optional. It joins Up next and the Coach plans around it, as with races the Coach adds. Before, only the Coach could add one, and the form asked for a finish time.

### Changed

- **Automatic Wi-Fi audio batches.** Send all or selected tracks with one click, up to 500 tracks and 1 GB per queue. CorosLink sends downloads of up to 100 songs and 256 MB, so 32 songs go in one download and the watch's finished screen needs one button press. Between downloads it asks you to press a button on the watch and waits up to 5 minutes. NetEase batches stay in one playlist, progress covers the whole queue, and settings are restored between batches. Cancellation or failure stops the rest of the queue.
- **Reuse Wi-Fi audio settings backups.** The saved backup for the same watch and COROS account no longer expires after 24 hours. Refresh it after changing account, region or watch download settings; encrypted storage, identity checks and settings restoration remain in place.

### Fixed

- **Bluetooth Read music lists NetEase songs.** They are read from the watch's NetEase storage (category 3), which the podcast query never covered. The watch stores no titles there, so songs show the names saved when CorosLink sent them, or their file IDs. If the NetEase list can't be read, the panel says so instead of showing none.
- **NetEase playlists like a music app.** Under On watch, NetEase playlists are a compact list; open one to see its songs, rename or delete it, and add songs from your library right there (Add selected, Add all). New playlist creates one. CorosLink remembers playlist names, since the watch keeps only IDs.
- **Songs sent over Wi-Fi show as Synced.** After each NetEase send CorosLink reads the watch over Bluetooth, so the playlist lists the new songs and library tracks found in a NetEase playlist or in Podcasts show Synced. Adding to a playlist skips songs it already has, so retrying a stopped queue doesn't duplicate them.
- **Delete NetEase songs and playlists.** Each NetEase song and playlist in the watch library has a delete button, and Delete all now includes NetEase. Like the COROS app, CorosLink removes songs from a playlist; the watch deletes a song's file once no playlist uses it and drops a playlist once it's empty. Each delete is confirmed first and checked with a fresh read.
- **Watch library grouped by where audio plays.** Read music shows Music, Podcasts and one group per NetEase playlist, named when CorosLink created it.
- **A more compact Wi-Fi audio panel.** Podcasts and NetEase are a two-way switch, the Toolbox status sits beside it, and the setup note and backup link share one line, so the track list keeps room to scroll. Transfer progress stays inside the open playlist for the whole send.
- **Failed and cancelled Wi-Fi audio sends no longer stay paused on the watch.** CorosLink now removes an unfinished download from the watch's queue when it restores settings, instead of pausing it. If the watch refuses (its USB cable is in), a running download is paused as before.
- **Wi-Fi audio no longer stops on a screen transition.** CorosLink waits up to 30 seconds for the watch's busy-screen flag to clear before a send, and up to 5 minutes between batches, where the watch keeps its download-finished screen up until a button press. Both waits can be cancelled. Other download blockers are still enforced. Failed transfers show their completed file count.
- **Read downloaded podcasts over Bluetooth.** Read/Refresh music now queries the watch's separate podcast inventory alongside its local MP3 list. A watch with podcasts and an empty Music folder shows those podcasts instead of zero tracks. Older uploads show file IDs when titles are unavailable; new transfers retain local display names. Verified with 20 podcast records read from the connected W332.
- **Delete podcasts over Bluetooth.** Podcast rows have a confirmation-protected delete action and refresh the watch inventory to verify removal. The recovered command has not yet been verified on physical hardware.
- **Delete all watch audio.** Delete all removes the listed local MP3s and podcasts after one confirmation, stopping on the first failure and reporting the number verified. NetEase tracks are excluded.

## [0.1.71] - 2026-10-31

### Added

- **Spanish.** Choose Español in Settings → App language. Every Spanish system locale, Spain and Latin America alike, picks it on first launch; menus, file dialogs and macOS permission prompts are translated too.
- **Hevy and Strava gym sessions on the calendar.** Strength workouts you logged in Hevy or Strava without your watch now show in Month, Week and List views. Click one to see its totals, every set and your Strava notes. Sessions that match a COROS activity aren't shown twice.

### Changed

- **The language pickers fit five languages.** The onboarding language step and the Settings → App language tiles no longer crowd at small window sizes.

## [0.1.70] - 2026-10-30

### Added

- **Watch faces for PACE 2, APEX 2, APEX 2 Pro, APEX Pro and VERTIX.** Studio can now build and convert faces for these watches, and community faces check compatibility with them when one is connected.
- **Copy map areas over USB.** In **Maps → Map areas** (formerly Wireless maps), choose **USB cable**, pick the squares you train in and click **Copy to watch**. CorosLink downloads the same maps the watch would fetch over Wi-Fi and copies them to the watch's drive, so the watch never goes online and you only use space for the areas you chose. It shows how much the watch still needs and how much it has free, skips areas already on the watch, and keeps downloaded areas on this computer for next time. This computer gets the maps from COROS, so COROS sees which areas you chose. Tested on PACE 4; PACE 4 Pro, PACE Pro and APEX 4 are in beta.
- **Cancel a map download waiting on the watch.** Downloads you sent to the watch over Wi-Fi now have **Cancel** in **Maps → Map areas → On your watch**, so a request still waiting for Wi-Fi (or part way through) comes off the watch. Unplug the watch's USB cable first: the watch won't cancel while it's plugged in. Tested on PACE 4.
- **Allow USB access without the COROS app.** When you plug your watch into a computer and it shows "Open the COROS App to authorize", CorosLink asks whether to allow it, if the watch is connected to CorosLink over Bluetooth. Choose **Allow** and the watch's drive opens on the computer, for music and maps. Tested on PACE 4; PACE 4 Pro, PACE Pro and APEX 4 are in beta.

### Changed

- **Activities open as a page.** In Training Hub, clicking an activity in the grid or calendar opens it as a full page that grows out of its card, like the sleep and metric pages. Back or Esc returns you to the card.
- **A bigger route map with a hover readout.** The activity page's map now spans the full width with the elevation profile beneath it. Hover the route to see distance, time, pace or speed, heart rate, power and elevation at that point. The expanded map shows the readout too.

### Fixed

- **Antigravity Coach starts on Windows.** Coach no longer hangs and says "Antigravity did not start a session" when Antigravity is the provider on Windows.
- **Official faces without a background open in Studio.** Plain black dials such as DIGITS2 were refused when opened for editing.
- **A USB map copy keeps its progress.** If the watch's drive dropped out mid-copy, the panel switched to Wi-Fi and hid the progress and Cancel while the copy kept running.
- **The activity page's Export / Raw JSON / View on Map bar sits flush at the bottom** without charts showing through under it.

## [0.1.69] - 2026-10-29

### Added

- **Open the full activity page from the calendar.** Click the expand button on a recorded activity in the calendar and its side panel grows into the full activity page from the Activities tab, with laps, race marking and export. Close it to go back to the panel where you left off.
- **Your COROS activity notes.** The note you wrote on an activity in the COROS app now shows on its activity page. Notes for older activities fill in gradually in the background, a few at a time.
- **Past races found from what you already know.** **Training Hub → Races** now suggests the recording from the day of a result you typed in, or of a target race whose day has passed. Mark it as a race and the result you typed in merges into it, keeping your official time, placing and notes.
- **Notes, gear and races on your phone.** A paired phone can now read your COROS activity notes, your gear with COROS's distances, and your races and target races, along with the course of each race recorded on COROS.
- **Faces from C-LINK open in Studio as projects.** On the phone, **Export for CorosLink desktop** on a face you made or remixed in C-LINK saves a project ZIP. Import it in Studio and the face opens just as it is on your watch, with its own background, separators and data icons, ready to keep editing.

### Changed

- **Antigravity sign-in says what it's waiting for.** While you sign in, Coach settings shows whether Antigravity is still starting, waiting for Google's page or checking your plan. If a step is slow, it also shows Antigravity's last message. Closed Google's tab? **Open Google's page** brings it back, and **Cancel sign-in** stops a sign-in that hangs. **Check** now asks Google again after a refusal, instead of showing the old answer.
- **Tidier activity panels.** Laps fit the calendar's side panel, and an activity with no distance and no height change no longer shows a flat elevation line.

### Security

- **Coach's local tool servers use @hono/node-server 2.1.5.** Versions before 2.1.3 could let a request to a static path skip a server's checks (GHSA-rmxm-3fg6-px4f). CorosLink doesn't serve static files through it, but now ships the fixed version anyway.

## [0.1.68] - 2026-10-28

### Added

- **Workout descriptions on the calendar.** Open a planned workout and its panel now shows the plan's description, the overview the coach or plan wrote for it, above the steps.
- **Planned workouts with their steps on your phone.** A paired phone can now read each workout on your calendar with its exact steps and description from Training Hub. That includes workouts COROS's own connection leaves out, such as plans in miles and Runna plans. Runs, rides, swims and gym sessions all come with their steps: a swim's strokes, each gym exercise with its weight and reps, a ride's % of FTP or speed, and targets set as a percentage of threshold pace or threshold heart rate.
- **Smooth or hard edges for digits in Studio.** Every digit layer has an **Edges** setting: **Smooth**, the default, or **Hard**. The Studio AI sometimes turned on hard edges for step, heart rate, calorie and battery numbers, which made them look pixelated. It now leaves them smooth unless you ask, and you can switch any face's digits back to Smooth.

### Fixed

- **Runna workouts show their paces on the calendar.** Steps from Runna plans showed "0:00–0:00/km" under names like "2km at 5:10/km". A step whose pace is only in its name now shows the name alone, and a pace Runna stores in seconds now shows as that pace.

### Security

- **Remote access uses cloudflared 2026.10.5.** Builds of cloudflared before 2026.10.2 trust certificates from intermediate authorities with weak keys. CorosLink now downloads 2026.10.5 and won't use a cloudflared older than 2026.10.3, whether it's an earlier download, one on your PATH or one you set yourself.

## [0.1.67] - 2026-10-27

### Added

- **Load, Resting HR, Steps and Calories open their own page.** In Training Hub, click one of these cards and it opens into a page like the sleep page: the last 7, 30 or 90 days, today against your average, a day-by-day chart you can click to see that day's activities, weekly totals and your weekday pattern. Load also shows your load balance, and Resting HR shows overnight HRV.
- **Import a compiled BIN as an editable face.** **Import watch face** in Studio now takes `.bin` files as well as ZIP and DAT. CorosLink turns the BIN back into an editable face, the way it opens official faces, and picks the watch for you when the screen size matches only one model.
- **Clear and semi-transparent shape fills in Studio.** Fill, gradient stops and line color now have **Clear** and an opacity percentage. A shape with a clear fill keeps its outline.
- **Move the simulation panel.** Drag Studio's **Simulation** panel by its heading to move it out of the way of the preview, and double-click the heading to put it back.
- **Coach remembers what you tell it.** Goals, injuries and niggles, the days you can train, your equipment and preferences now carry over to your next conversation, with any provider. Each time the Coach saves, changes or forgets something, a line in the chat says so, with **Undo**. **Coach settings → Coach memory** lists everything it knows, and you can edit, add or delete facts there.
- **Coach knows your races, zones and how fresh your data is.** It reads your target races and race results, your watch's heart-rate, pace and power zones, and when your watch and COROS last synced. If you mention a run it can't see yet, it tells you to sync instead of assuming you skipped it.
- **Target races.** Tell the Coach about a race you're training for and it prepares a card to add it, with a goal time and an A, B or C priority. Target races appear under **Up next** in **Training Hub → Races**, with a countdown and goal pace, and you can remove them there.
- **Coach checks your plan, the weather and your lifting.** It compares planned and completed workouts day by day (done, partial, missed, over), counting only workouts COROS or you linked to an activity. Before a hard outdoor session it checks the forecast for heat, humidity and air quality, and it reads your actual sets, loads and estimated one-rep max per exercise from COROS, Hevy and Strava before suggesting heavier weights.
- **Coach can update your zones, after you approve.** It can propose new threshold heart rate, max or resting heart rate and threshold pace for your watch, which apply when you click **Update watch** with the watch connected over Bluetooth.
- **Full color for watch faces you compile yourself (experimental).** On AMOLED watches, tick **Full color (experimental)** on the **On watch** tab or in **Send → Install on watch**, and images with more than 256 colors — photo and gradient backgrounds, glowing fonts — are stored exactly instead of being reduced to a 256-color palette, the way COROS's own catalog faces store them. The face gets larger: a typical one goes from about 300 KB to 500 KB, and a face that would pass the 3.1 MB a watch accepts is built with palettes instead, with a note saying so. Memory-in-pixel watches don't use it. Not yet confirmed on a watch.
- **Smooth edges for memory-in-pixel watches (experimental).** On PACE 3, APEX 4, NOMAD and VERTIX 2/2S, the same spot offers **Smooth edges (experimental)**. COROS rounds the soft edges of digits and icons to the watch's four opacity levels in a way that drops faint edge pixels and makes others solid. With the option on, CorosLink picks each edge pixel's opacity and color for how the watch actually blends them, so the edges step less. Solid pixels, transparent pixels and backgrounds stay exactly as COROS writes them. Not yet checked on a watch.

### Fixed

- **Time in zones no longer repeats on activity details.** The Time in zones card could appear again and again on an activity's page as its data updated.
- **Smooth edges on faces you compile in CorosLink.** Anti-aliased text, icons and backgrounds with more than 256 colors came out slightly jagged next to the same face installed with a COROS share link: CorosLink scattered dither noise along soft edges. It now dithers only smooth gradients, as the COROS app does, so edges stay clean and gradients still don't band.
- **Backgrounds on memory-in-pixel watches now match a COROS share-link install pixel for pixel.** For PACE 3, APEX 4, NOMAD and VERTIX 2/2S, CorosLink approximated the photo treatment the COROS app gives backgrounds, so colors and dither patterns differed. It now follows COROS's steps exactly, including the thin black ring COROS draws round the edge, and blends soft-edged backgrounds over the face's background color. Picker thumbnails are no longer dithered, as in COROS.
- **Saving a strength workout made in the COROS app keeps its exercises' names.** The workout editor saved every exercise you hadn't swapped as "Training" with a generic description, replacing the name and description COROS had stored, so CorosLink showed "Training" when you opened the workout again. HYROX stations had the same problem.
- **Distance zones use COROS's 5 km steps.** Training Hub's distance chart labelled COROS's buckets 0–10, 10–20 km and so on. They are 0–5, 5–10 km and so on up to 25+ km, so a 7 km run no longer shows under 0–10 km.
- Seated Dumbbell Shoulder Press (T1016) shows its name in strength sessions and the workout editor instead of its code. COROS's catalog gives it only a Chinese name.

## [0.1.66] - 2026-10-25

### Added

- **Bluetooth, Do Not Disturb, airplane and sleep indicators on any face.** In Studio, **Add → Device** lists every status indicator the template doesn't have. Pick one and it appears inside the dial with Studio's own icon, drawn like COROS's: a Bluetooth symbol or a bell, struck through in red while disconnected or muted, a plane, a bed. No image file is needed. Choose **Official** or **Replace again** on the layer to change it. Studio writes it for every watch size, including the 240–280 px screens of APEX 4, NOMAD and VERTIX.
- **A battery icon for faces without one.** On a template with no fixed battery icon, **Add → Battery icon** did nothing. It now adds a twelve-state battery (charging, empty, then 10–100%) under the time; swap in official or your own states on the layer.
- **Weekly training load and AQI level artwork in Studio.** Both layers now have a **State artwork** component, like stress's: seven images each, off until you turn it on. AQI's frames are no data and then the six US EPA bands, from Good to Hazardous; weekly load's levels are not known, so Studio previews them in steps and claims no meaning for them. Faces that already carry the artwork open with it. The counts and order aren't yet confirmed on a watch.
- **Lunar date in Studio.** Add **Lunar year**, **Lunar month** and **Lunar day** under Calendar. The watch draws them only while its language is Chinese; Studio writes both the Simplified and Traditional tables. The year is a stem, a branch and 年, the month names include a leap-month marker, the day has 30 names, and the preview follows the simulation date. Not yet confirmed on a watch.
- **Airplane and sleep indicators in Studio.** Two more status images sit beside Bluetooth and Do Not Disturb in the layer list. The watch shows the airplane image where the Bluetooth indicator goes while airplane mode is on, and the sleep image where Do Not Disturb goes while sleep mode is on.
- **The barometer is selectable again.** Pick Barometer among the selectable data. COROS's compiler fails on the layout Studio used to be able to write, so Studio writes only the one that compiles, and CorosLink's own compiler now writes that record.
- **Stress level artwork in Studio.** A stress layer now has a **State artwork** component, like stamina's: five images, for no data and then Relaxed, Low, Medium and High. It's off until you turn it on, and you import your own images for it. Official faces that carry stress level artwork open with it as part of the stress layer. The order of the images isn't yet confirmed on a watch.

### Fixed

- **Airplane and sleep indicators keep their positions when exported.** Hiding the Bluetooth or Do Not Disturb artwork could make both mode indicators appear in the same corner on the watch. Their positions now survive export at every watch size, including always-on faces, and images dragged partly outside the screen keep the visible portion where Studio previews it. Export also accepts these indicators on templates that did not originally include them.
- **New status indicators stay inside the dial.** Adding an indicator to a draft with an old off-screen layout offset now places it inside the round face, where it is visible on the watch.
- Opening an official face that has a barometer control now reads its position and trend icons correctly.
- **The Studio AI can move a status indicator it just added.** Placing a new Bluetooth-off image failed with "bluetooth_on_icon does not support placement", because the states without an image blocked the move. The AI is also told to add these indicators through Studio rather than by editing config files.
- **Config files edited for other watch sizes are marked.** Project → Config files shows one watch size at a time, so an edit left on another size stayed out of sight; a Bluetooth line copied from 800×800 put the icon off the 260×260 screen. The size list now marks every edited file and names the other edited sizes.

## [0.1.65] - 2026-10-24

### Changed

- **A clearer editor for strength workouts.** In the Training Library, each exercise in a strength workout folds into one row showing its picture, name, and sets × reps @ load with rest, so a six-exercise session fits on one screen. Click a row to open it; one opens at a time. **+ Exercise** adds an exercise at the end, opens it and puts the cursor in the movement search. The step type is now a small dropdown beside the exercise name instead of a large "Training" heading, and on strength steps it reads Exercise. The demonstration has a single play/pause button instead of the browser's video controls, and you can click the clip to pause it. Warm-up, rest and cool-down steps no longer show an intensity picker whose only choice is Not set. Cards are now plain, with the step type's color on a thin edge instead of tinting the whole card green.

### Fixed

- **Editing a strength workout no longer throws away your changes.** The editor reloaded the workout every couple of seconds, so edits disappeared, the dialog jumped back to the top and the demonstration restarted.
- **The strength editor opens without flickering.** It used to paint the form first and then swap in the exercise library, each exercise's picture and the demonstration one after another. It now shows the whole session at once and remembers the exercise library between edits, so reopening an editor is quick. The demonstration starts on its cover picture instead of a loading spinner.
- **Cancel and Exercise instructions in the workout editor match the rest of the app.** Cancel looked like a plain gray system button, and the instructions box used a gray background with a typewriter-style font.

## [0.1.64] - 2026-10-24

### Added

- **Download a template's images from Studio.** Select a template asset, such as an analog hand, a center cap or a data icon, and choose **Download** to save it as a PNG. To recolor it, for example the orange stripes on MELLOW's hands, edit the colors, then choose **Replace image** on the same layer. A hand you import as a new image with Add → Image is a still picture and never turns. Studio saves the template's largest copy at its full canvas size. A hand turns around the exact center of its image, so keep that canvas size. Studio resizes the one image for every watch. If you already replaced the image, **Download** saves your replacement.

### Fixed

- **Swim totals on watch faces show their distance, not a rounded 0 or 1** ([#153](https://github.com/JunAkerBuilds/CorosLink/issues/153)). In metric units the watch counts swims in kilometres, like runs, and rounds to a whole number, so a 750 m week showed `1` and 300 m showed `0`. Studio drew those layers in metres. Today's and weekly swim layers now have a **Decimal point**, on by default, so 750 m reads `0.75 km`. In imperial units swims count in yards, so a decimal point shows hundredths of a yard. Runs and rides can turn it on for `12.34` instead of `12`. Studio's swim unit now reads km, and the preview rounds like the watch when the point is off. CorosLink's compiler writes the point; COROS's own compiler ignores it. Firmware analysis points to this fix, but it isn't yet confirmed on a watch.
- **No more "Service exceptions" for `/activity/fit/getImportSportList` in the error report.** Since 0.1.63 it appeared each time Training Hub loaded. CorosLink read sport names from that address, but COROS uses it for its list of FIT imports, so the request always failed and CorosLink used its own sport names. It no longer makes the request, and sport names stay the same.
- **Naps show up in Training Hub.** COROS's sleep overview lists naps on lines CorosLink didn't read, so every nap was dropped and a day with only a nap showed no sleep at all. The sleep card now shows the nap, with its times on hover, or None on a day without one. Past 7 nights shows a single nap's times under its duration, and a nap-only day shows the nap instead of No data.

### Security

- Updated Electron to 42.11.16, which stops trusting certificates from compromised eMudhra intermediate certificate authorities.
- Updated Zod to 4.6.7, so validating an oversized list can no longer exhaust memory, and body-parser and fast-uri, which the MCP SDK behind Coach and Watchmaker uses. A request with trailing bytes after a compressed body can no longer stall a local MCP server, and URIs with spoofed schemes or hosts are parsed correctly.
- Updated undici, which is only used while building the installers.

## [0.1.63] - 2026-10-23

### Added

- **Rename past activities.** Click the pencil beside an activity's title, or double-click the title, in the activity details or in the Calendar's day panel. Press Enter to save the new name to COROS, the same change Training Hub makes, or Esc to keep the old one. Names can be up to 150 bytes, Training Hub's limit. CorosLink reads the activity back from COROS to confirm the name was saved, and the Activities list, Overview and Calendar update at once. In Local-Only Mode the name changes only on this computer.

### Fixed

- **Watchmaker and external AI tools work on detailed watch faces again.** On a face with a weather indicator and several digit fonts, every Watchmaker request failed with "The automation payload contains too many or too much image data", so the assistant couldn't read the face, let alone change it. The editor tools gave up past 128 images, and a weather indicator alone has 82. They now take up to 2048. A font sheet shared by many layers also counts once toward the size limit instead of once per layer.
- **Sleep and daily health work with a COROS server you added yourself.** If you removed the built-in COROS server from MCP Servers and added a COROS address yourself, such as the European `https://mcpeu.coros.com/mcp`, the Coach could use it but the Training Hub couldn't find it. Its sleep card showed no sleep, and **Connect COROS data access** failed with "Unknown MCP server "coros"". Sleep, daily health and health insights now use that server. So do the Coach's Save to COROS review cards and its COROS permission switches, which it also bypassed. Local-Only Mode signs it out with the rest of COROS. With no COROS server at all, **Connect COROS data access** adds the built-in one back, on your account's region.
- **Long workout names keep their words on the watch.** A workout name longer than 39 bytes, such as "2026 Block 6 Threshold Build W3D4: Recovery Run", was cut mid-word when sent over Bluetooth. The watch joins the two parts with a space, so the run was recorded as "… Reco very Run". Names now break between words. Planned workouts on the watch get the fix at the next calendar sync. A workout sent on its own needs to be sent again.
- **The Strength page's loading notice is translated.** "Reading 5 more sessions from COROS. The map fills in as they arrive." stayed in English in every language. It now reads in French, Portuguese and Chinese, with the right singular or plural. In the body map's Muscle groups list, Back reads Dos, Costas or 背部 instead of the word for going back, and the Chinese names for hamstrings and shoulders are corrected.

## [0.1.62] - 2026-10-22

### Added

- **Font size and weight for every font in Watch Face Studio.** UV, barometer, humidity, wind, temperature and the face's other live data fields now have **Weight**, **Style** and **Font size** beside their Font, like time and metrics. Font size replaces their Scale box. Each component, such as the label or the number, can set its own weight and size. The time and date separators, the exercise separator and the AM/PM indicator get Weight, Style and Font size too, and text layers get the same Weight and Style menus, italic included. All Font sizes use the same pixels, so equal numbers draw the same size.
- **Sensor temperature takes a font too.** It used to keep the template's own digits on the watch whatever you picked. It now draws its own, so Font, Weight, Style, Font size and Rotation work as they do on the other metrics.

### Fixed

- **A label no longer looks like a second font.** Text too wide for its spot, such as "UV" beside the UV index, was squeezed narrower, so it read as a condensed font next to its number. It now shrinks evenly instead.

### Security

- Updated Electron to 42.11.9, which stops trusting frame sizes reported by the graphics process and fixes pointer-lock permission requests that could be attributed to the wrong frame.
- Updated ip-address to 10.7.4, so a single very long IPv6 address can no longer stall the process.

## [0.1.61] - 2026-10-22

### Added

- **Calendar list and filters.** The Training Calendar has a **List** mode beside Month and Week: one row per workout or activity, grouped by day, with the full titles the grid cuts off. A filter bar shows only planned workouts or only completed activities and hides whole sports, in any mode. CorosLink remembers the mode and the filters.
- **Open a workout on its day.** Upcoming workouts in the Training Hub, and today's sessions and Coming up on the Overview, now open that workout in the Training Calendar: it moves to the day and highlights the workout.
- **Past 7 nights.** Click the Training Hub's sleep card, or its **Past week** pill, for a page on your last week of sleep: average night and sleep score against the week before, bedtime and wake-up and how steady they were, time awake, and overnight resting HR and HRV. A chart draws each night from bedtime to wake-up on one clock, and selecting a night shows its score, stages, wake-ups, naps and heart readings. Back or Esc returns you to the same place in the hub.

### Changed

- **Coach shows what it's doing.** From the moment you send a message, Coach shows what it's working on, such as checking the provider, connecting tools or reading your training data, with a clock. After 20 seconds with nothing written yet, it says it's still working. The conversations list shows the same status and gains a new chat button, search, and a delete button that appears on hover.
- **A new look for the Training Library.** The library takes the Overview's raised cards. A plan's tile leads with its sport's icon and shows its weeks as bars, and a plan on the calendar reads "Week 3 of 10" with that week lit. A plan's status and a "Calendar differs" warning now read in full.
- **Today on the Overview.** Today's sessions are tiles with their sport's icon, and the whole tile opens the workout. Rest days and days with nothing scheduled use the same tile, and Coming up rows line up in columns.
- **Embedded fonts in Watch Face Studio.** A face whose font isn't installed on this computer but whose glyphs are saved with the project now reads **Not installed** in yellow instead of red **Missing font**: the face still looks right, and you only need the font to change its text. A font with no saved glyphs stays red. Both link to dafont.com, and the font picker's sample is drawn from the saved glyphs.
- **Away from home** says when the network you're on blocks Cloudflare's tunnel. School, office and hotel networks often block the port Cloudflare's connector needs (7844), so your iPhone can't reach this computer through them. The Remote access panel now says so instead of only "Not connected", and CorosLink reconnects by itself on another network or a phone hotspot. A connector that can't get out at all now reads Offline instead of staying on Linking.

### Fixed

- In the Training Library, a workout tile with tags no longer cuts off its footer, and a list row's second line no longer cuts off at "Un..." or "CO...".
- Watch Face Studio's font notice reads correctly in French, Portuguese and Chinese, including where each font is used. Font samples are readable in the light theme.
- The Overview's "Next up" line on a rest day is translated.

## [0.1.60] - 2026-10-21

### Added

- **Training labels.** Runs and rides in Training Hub now say what they trained: Recovery, Aerobic, Tempo, Threshold, VO2 Max or Anaerobic, with the session's shape beside it, such as **Intervals 6 × 1 km**, strides or a long run. The activity's page says why it got its label. CorosLink reads it from COROS's own heart-rate and pace zones after a ten-minute warm-up, and from the reps of a structured workout or the laps you pressed. A hot easy run whose heart rate drifts up still reads as Aerobic when its pace stayed easy. Activity cards and the list show a session's label once you've opened it.
- **Cycling VO2 max.** COROS now estimates a VO2 max from rides. Once it has one, the VO2 max widget gets a **Run** / **Ride** switch, and Coach's fitness trends include both.
- **Split chart.** An activity's chart has a **Split** layout: pace, effort pace, power and grade on top, heart rate, cadence and running form below, on one clock, with elevation behind both.
- **A .deb for Debian and Ubuntu.** Linux releases now include a `.deb` beside the AppImage. It updates in-app too and asks for your password to install an update.
- **Local-Only Mode (experimental).** Turn it on in **Settings → Privacy & local data** and CorosLink uploads nothing to COROS. A watch with Wi-Fi turned on can still upload by itself. **Sync watch now** in the watch menu reads activities, sleep, heart rate, HRV, stress and Health Checks from a PACE 4, PACE 4 Pro, PACE Pro, PACE 3 or APEX 4 over Bluetooth, and the Training Hub shows them from this computer. Tested on PACE 4 with macOS; other watches, and Windows and Linux, are in beta. Workouts, plans and the calendar stay on this computer too; your COROS workouts, calendar and activities stay in your COROS account. You can also import FIT files and save a backup, optionally encrypted. Syncing never deletes your recorded data from the watch or marks it as synced. You still sign in to COROS once, so CorosLink can save the watch key. Without COROS, Strava and TrainingPeaks stop receiving your activities, and the watch gets no firmware updates.
- In Local-Only Mode, a sync also puts your training calendar on the watch and updates its GPS satellite data when COROS has newer data. Workouts with zone or % targets aren't put on the watch calendar. If the watch has a training plan from the COROS app, CorosLink asks before replacing it, and **Settings → Privacy & local data** turns that permission off again.
- **Automatic sync** in the watch menu syncs every 1, 3, 6 or 12 hours while CorosLink is open in Local-Only Mode. It is off until you turn it on.
- **Watch settings and training profile.** Change units, time format, display, do not disturb and other watch settings, plus your heart-rate and pace thresholds and heart-rate zones, in **Settings**. Settings with a lock can only be changed on the watch. The gear in the watch menu opens them.
- **Weather on your watch.** The forecast, including air quality (US AQI), comes from Open-Meteo for the place you choose in **Settings → Weather location**, or the Overview's location.
- **Send to watch** in the Training Library puts a workout on the watch over Bluetooth.
- In Local-Only Mode, the Training Hub shows the figures your watch stores with each activity: **VO₂ max**, the time until you're **recovered**, and **Base Fitness, Load Impact and fatigue**. The Overview's readiness card counts down the same recovery time.
- In Local-Only Mode, the **Resting HR** card shows CorosLink's own figure: the lowest 30-minute average of your heart rate while you sleep, on the morning you wake up. It can differ from the figure on your watch or in the COROS app.
- **Back up the watch key.** In the watch menu, **Connection details → Watch key → Back up watch key** saves the key to a file protected by a passphrase. **Restore watch key…** puts it back on this or another computer without signing in to COROS again. Keep the file and the passphrase safe: anyone with both can sign in to your watch, and the passphrase can't be recovered.
- **Delete plans in a batch.** Select plans or templates in the Training Library and **Delete** them together. The confirmation lists them and says what goes with them: a COROS plan is deleted from your COROS account, and a plan on the calendar takes its upcoming workouts with it. If one can't be deleted, the others still are, and it stays selected. **Select all** in the selection bar picks every plan, template or workout that matches your filters.
- **Fonts for template weather and health fields.** In Watch Face Studio, the Font picker now redraws a template's Current weather, UV, barometer, humidity and wind digits in the font you pick. **Keep template font** puts the template's own digits back.
- **Size the status icons.** Studio's Height field and Reset size now work on the template's own Bluetooth and Do Not Disturb icons, and **Match height** in the align bar sizes them to the text beside them.
- **Tint PNG fonts.** A layer's Tint color now recolors its PNG font, official COROS fonts included. **Remove tint** brings back the font's own colors.
- **Every font weight.** A weight the font family doesn't include, such as Arial Light or SemiBold, is now drawn thinner or bolder instead of as Regular or Bold. A font that comes in only one weight, such as DIN Condensed, draws as it is.

### Changed

- **Time in zones** now shows on every activity page, including the calendar's, and on strength sessions (heart rate only). Pace zones read as COROS's six named zones: COROS stores Threshold in two halves, which now show as one. Accounts on the Max HR model see that model's zone names, and runs get an **Effort pace** scale, which trail runs open on.
- Grade-adjusted pace is now called **Effort pace**, as COROS calls it.
- Connecting a PACE 4, PACE 4 Pro, PACE Pro, PACE 3 or APEX 4 now sets its clock and time zone, keeping its 12/24-hour setting, and sends the weather once a location is known. Other watches keep their clock as it is.
- Closing a sign-in window is no longer logged as an error.
- CorosLink remembers your watch's Bluetooth identity and serial number the first time you connect it from the watch menu. If another device answers with your watch's name, CorosLink sends it nothing and asks before connecting, and automatic sync pauses until you connect your watch from the watch menu. A watch whose Bluetooth address changed is still recognized by its serial number.
- **Save keeps the plan open.** Saving a plan in the Training Library keeps its editor open, so **Add to calendar** is one click away.
- **Add a plan you're partway through.** Add to calendar asks when Week 1 starts and the first day to add workouts from. A plan you've already started keeps its own days; workouts before that first day stay off the calendar, and the preview lists them as skipped. Moving Week 1 to another weekday says so.

### Fixed

- **Coach reads HRV on the right side of a workout.** COROS files each night under the morning it ended, so a date's HRV, resting heart rate and sleep were measured before that day's training. Coach's fitness trends now label them as the night before, so Coach no longer reads a low HRV as the result of the session that came after it.
- **Records count moving time.** Cycling, swimming and walking bests, totals, weekly work and the longest session now use moving time, as COROS does, so a café stop no longer slows your fastest ride or stretches your longest one. A strength session's duration is its moving time too.
- **Weekly Activity shows an empty week.** On a week with no training yet, the chart draws empty days instead of "No weekly activity data yet.", and its scale no longer repeats numbers.
- **The activity globe keeps places it couldn't load.** An activity whose route failed to load, for example while offline, stayed off the globe for good. CorosLink now tries again next time. Indoor activities no longer download a GPX file looking for a route, and a route download that stalls gives up after 30 seconds.
- In the workout editor, strength exercises from workouts made in the COROS app show their names instead of codes such as T1178.
- **Coach's best efforts ignore GPS jumps.** A jump in an activity's GPS distance could become a fake fast 400 m or 1 km, and then Coach's best for the period. A step faster than a sprint on foot, or about 110 km/h on a bike, now breaks the effort there.
- **Coach's aerobic decoupling leaves out the warm-up.** It now starts after the first 10 minutes, needs 20 steady minutes after that, and is left out for trail runs, hikes and rides without power, where terrain sets the pace. Activities Coach has already read are worked out again from their saved FIT files.
- **Coach counts strength sets once.** For a strength session, Coach used a lap table that listed each exercise's sets and then a summary row repeating them. It now gets each exercise's sets with reps and weight.
- Two Portuguese watch face labels used post-1990 spelling.
- **Stop works while Coach is still getting ready.** Pressing Stop while Coach was checking its connection, reaching COROS or reading your attached files used to be lost, and Claude or Gemini then answered the whole turn anyway. The turn now ends at once and nothing is sent.
- **Changing a Claude setting no longer hides the conversation.** Picking a model or changing what Claude may see used to swap the conversation for the sign-in screen until you reopened Coach. Only a new Claude executable path checks the connection again, once you stop typing it.
- **Claude Code starts less often.** Coach no longer launches Claude Code twice to check its version and sign-in before every answer and every conversation title; a recent check is reused, and a lapsed sign-in still shows when an answer fails. Waiting for a Claude sign-in now checks every 3 seconds for up to 3 minutes.
- **Coach uses your newest Claude Code.** CorosLink used to keep the first Claude Code it found as if you had typed its path, so an updated or second install was never used. It now picks the newest version among the installs it finds (on Windows, the `.exe`, including the one npm installs), and keeps only a path you type yourself. A path it saved for you earlier is let go once. Gemini CLI no longer saves a path for you either.
- **Claude Code runs in its own empty folder.** Opened from the Dock or Finder, CorosLink used to start Claude Code in the system's root folder. It now runs in a folder of its own inside CorosLink's data.
- **Long Coach conversations stay within limits.** ChatGPT and Local used to receive the whole conversation every time, and Claude and Gemini silently dropped everything before the last 30 messages. Every provider now gets the newest messages that fit its budget (smallest for Local models), and Coach is told when earlier messages were left out. An attached document's text travels with your next three messages, even when older messages are left out to fit; after that Coach knows it was shared and can ask you to attach it again.
- **Coach's instructions are shorter and steadier.** Each tool rule is stated once, and only when that tool is available (for example, nothing about deleting workouts when Claude may not touch your calendar). The parts that never change come first and the date, time and training snapshot last, so providers can reuse what they cached from your previous message.
- The conversations list no longer rebuilds every row's date for each word Coach writes.
- **COROS sign-in opens only when you ask.** Opening CorosLink or refreshing Training Hub used to pop up the COROS data access sign-in window whenever it wasn't connected, and could turn a disabled COROS server back on. Background loads now reconnect quietly with the access you already granted. Sign in from **Connect COROS data access**, now also on the Sleep card, or from Coach; a disabled server stays off until you connect it yourself.
- **Sleep and daily health appear as soon as COROS connects.** Connecting COROS data access from any of its Connect buttons now loads your sleep and daily health right away, without a Training Hub refresh.
- **Up next stays current.** Moving, deleting or adding a workout on the calendar, or scheduling one or a plan from the Training Library, now updates Overview's Up next straight away.
- **No more sign-out storms when the COROS session expires.** When several Training Hub requests found the session expired at once, each could log in again and end the others' new session, sometimes signing you out. Requests now reuse the first new session, a newer session is never cleared, and an expired session no longer makes CorosLink try every COROS region first.
- **An expired COROS session no longer shows as connected.** When COROS stopped accepting the saved session, Training Hub still said **COROS connected**, but recovery, weekly activity, VO2 max, load, steps and calories stayed empty. CorosLink now checks the session with COROS and tries to renew it from your saved login. If that can't work, for example because COROS wants the code it emails you, Training Hub returns to its sign-in view and says the session expired. With a saved account, **Sign in** starts again and asks for the emailed code when COROS needs it. Overview and the calendar show you as signed out too.
- An account with no COROS training plans no longer shows "Training plans: COROS sent a plan list CorosLink couldn't fully read" in the Training Library, and strength edits on such accounts no longer stop to ask whether a calendar workout belongs to a plan.
- **A copy of a COROS plan goes on the calendar.** Add to calendar failed for every workout of a plan copied from COROS, with "Library workout not found." A copy now schedules the plan's own workouts, and the preview names any workout it can't add before anything is written. A plan left half-added by such a failure no longer stays stuck: refreshing the Training Library clears it, so it can be added again.
- **Current weather keeps its ° and minus sign.** On a face started blank in Watch Face Studio, exports showed Current weather without "°" or a minus sign, while the preview showed both.

### Security

- Updated Electron to 42.11.3, which fixes HID and USB permission checks that could be attributed to the wrong website.

## [0.1.59] - 2026-10-20

### Added

- **Attach files to Coach.** Click the paperclip, drop files on the conversation, or paste a screenshot to send Coach a PDF, Word document (.docx), text, CSV or Markdown file, or an image, up to six at a time. Coach reads a document's text, tables included, and looks at scanned pages and images, so you can hand it a training plan you made elsewhere and ask it to put the plan on COROS. It drafts the workouts for you to review before anything is saved. Files go to the Coach provider you chose with each message; CorosLink keeps a copy with the conversation, so you can open it from the transcript, and deletes it with the conversation.
- **Gemini CLI in Coach.** Coach can now run the Gemini CLI installed on your computer, alongside ChatGPT, Claude, OpenRouter and Local. Pick it in Coach settings. It keeps the CLI's own sign-in (an API key, Vertex AI or Google sign-in), and CorosLink never reads or stores your Google password or Gemini credentials. In Coach, Gemini can only use Coach's COROS tools; its own file, shell, web and memory tools are switched off. Google stopped offering Google sign-in to individual accounts in June 2026. If Gemini refuses yours, Coach shows Google's reason, and **Check again** tries once more.
- **Coach keeps C-LINK's Lock Screen up to date.** While a linked computer runs a Coach answer, C-LINK's Live Activity now shows whether Coach is thinking, looking at your data or writing, and how the answer ended (replied, waiting for you, or failed), even with the iPhone locked. CorosLink sends the relay only the step and a word count, never what Coach writes or which data it reads.
- **Clear all chats.** The conversations list in Coach has a **Clear all chats** button that deletes every conversation for the current provider, after you confirm.
- **Link workouts and activities yourself.** Right-click a past workout on the calendar to link it to one of that day's activities, or right-click an activity to link it to one of the day's open workouts. **Unlink activity** removes a link, and **Restore COROS link** brings back one COROS made. Your links stay in CorosLink and don't change anything on COROS. The Training Library's activity picker also offers that day's activities.
- **More readouts on a chart page.** In Watch Faces, a chart can now show several readouts. **Add data** places another one beside the page's others. Pick a readout in the layer list to edit it while the graph stays put, or drag the readout or the graph on its own. The layer list groups each chart into its pages and their readouts, in the order the watch shows them: barometer and tide with bars, sun with sunrise, moon with moonrise, and each daily page with all three readouts. If a page needs a readout you didn't add, CorosLink adds an invisible one so **Back** still moves through the pages. The preview shows weather only on the pages where the watch does (none on the sun and moon pages). Not every page has been checked on a watch yet.
- **Weekday and month as words.** In Watch Faces, show the weekday or month as TUE, Tue or Tuesday, translated into the watch languages you pick in **Send**.
- **Open your private faces from the website.** **Open in CorosLink** on one of your private faces at watchfaces.coroslink.com now works when CorosLink is signed in to the website with the same account. Signed out, it tells you to sign in under **Settings → Account**.
- **Choose how far back the error report goes.** **Settings → Error logs** can show and copy the last hour, 12 hours, day or 7 days, so you can share a fresh problem without a week of older errors. An error that is still repeating counts as recent.

### Changed

- **One switch for Coach on your iPhone.** In Coach settings → **Remote access**, **Reach Coach from your iPhone** now turns on both home Wi-Fi access and, once you're signed in to your CorosLink website account, access from away. Under the switch, **This Wi-Fi** and **Away from home** show each route's status. Turning it off stops both but keeps this computer linked, so C-LINK finds it at the same address next time. **Sign out** still unlinks the computer, and CorosLink still asks before downloading Cloudflare's `cloudflared`.
- **The calendar no longer guesses which activity completed a workout.** A planned workout now pairs with an activity only when COROS linked them (you started the workout from the plan on your watch) or you linked them yourself. Before, any activity on the same day could be paired with it. Calendar times show moving time, like COROS's calendar.
- **One Font size for every number.** In Watch Faces, time, date, fixed and selectable metrics all use the same **Font size** field, and the preview measures the same font the watch draws.
- **The error report catches COROS sync problems.** Failures in Training Hub, Coach's COROS tools, calendar sync, activity backup and missing COROS health data now show up in the error report even when CorosLink quietly fell back to saved data. The report starts with which COROS servers your accounts use (no email or IDs), and a failure that keeps repeating is one entry with a count.
- In Watch Faces, analog hands are listed with the other Time layers.

### Fixed

- **Sleep keeps loading after COROS's update.** COROS renamed the tool CorosLink reads sleep from. CorosLink now reads the new one, in one request instead of about twenty. A night your phone hasn't synced yet no longer replaces last night's sleep with an empty one.
- **Resting heart rate matches COROS.** Training Hub's Resting HR card showed a lower all-day figure, so it disagreed with COROS every day. It now shows the same overnight resting heart rate as COROS's own chart.
- **Watches connect on Windows again without removing them first.** CorosLink 0.1.57 and 0.1.58 paired the watch with Windows on every connect. Once the watch forgot that pairing, for example after pairing with your phone again, every connect failed until you removed the watch under **Settings → Bluetooth & devices**. CorosLink now connects without pairing unless the watch asks for it. If an old pairing is what's failing, it removes that pairing and tries once more.
- **Workouts deleted in the COROS app leave the Training Library.** A workout you deleted in the COROS app, or in CorosLink, could come back in **Training Library → Workouts** whenever COROS didn't answer and the Library showed its saved copy. Now it disappears the next time the Library refreshes, along with any tags you gave it in CorosLink.
- **A stalled COROS request gives up after 30 seconds.** Training Hub and Library actions such as **Delete** no longer spin for minutes when COROS stops responding. They stop with a message to check your connection and try again.
- **Hidden features stay out of Overview.** After you hide a feature from the sidebar, Overview no longer offers links or tiles that open it, such as **Open in Training Hub**, the Calendar arrow, or the Media counts on the watch panel.
- In Watch Faces, the selection box around a time part with a font size fits its digits. It was about a third taller. Watchmaker moving a chart readout now moves the readout, as dragging does, instead of shifting the graph.
- Error reports keep long API paths and file names readable. A path such as `/activity/fit/getImportSportList` showed as `[redacted]`.

### Security

- Updated dependencies with newly published vulnerabilities, including Vite, Hono (used by the MCP SDK behind Coach and Watchmaker) and the certificate bundle in the bundled Python.

## [0.1.58] - 2026-10-19

### Added

- **Hide features you don't use.** Right-click the sidebar to hide a feature or bring one back, or switch features on and off in **Settings → Sidebar**. Overview and Settings always stay. If you hide your startup view, CorosLink opens on Overview instead.
- **Group the lap table by distance.** In an activity's **Laps** table, switch between the watch's own laps, 1 km, 5 km or 10 km splits, and the whole activity, like Training Hub. Only the groupings COROS sends for that activity appear. The fastest lap or split in each view is marked **Fastest**.
- **See which plans are on your calendar.** In **Training Library → Plans**, plans with workouts on your COROS calendar show **On calendar** and the week you're in ("Week 3 of 14"). This includes COROS Plans the Coach put on your calendar. Filter by **On calendar** to see only those.
- **Make watch faces without signing in to COROS.** **Watch Faces → Create** lists the editable templates for every supported watch without a COROS sign-in, and **Start blank** and **Change watch** work signed out too. You still sign in for **Official faces**, **My faces**, sending a face to the COROS app, and getting your watch key the first time you install over Bluetooth.
- **Distance markers on the route map.** An activity's route shows numbered chips at every kilometre, or every mile in imperial units, at the points where the watch counted them. Long rides space them out (every 5 or 10 km) so the map stays readable.

### Changed

- **Maps add to what's already on the watch.** When the COROS app has already installed part of a region, **Transfer selected** copies only the tiles the watch is missing, and the free-space check counts only those. Before, the watch needed room for the whole package.
- **Choose Local Map Folder is gone.** Maps install from the COROS packages you download in **Maps → COROS Maps**.

### Fixed

- **The calendar dialog fits small windows.** Adding a plan to the calendar or removing it no longer cuts off the title or the confirm button. Workouts are grouped by week with their sport, the summary shows the date range, and the button says how many workouts it adds or removes.
- **Delete plans that are on your calendar.** In **Training Library → Plans**, a plan you added to the COROS calendar, such as a Coach plan saved to the calendar, had a greyed-out delete button until you removed its workouts yourself. Delete now removes its upcoming workouts from the calendar first, then the plan. Past days stay.
- **Delete plans you sent to COROS.** Coach plans saved as a COROS Plan now have a delete button in **Training Library → Plans**. It deletes the plan from your COROS account, not just from CorosLink. If the plan is on your COROS calendar, CorosLink ends it there first, which removes its upcoming workouts; past days stay. Before, only the COROS app could remove them.
- **Plans deleted in the COROS app leave the Training Library.** A COROS plan you deleted in the COROS app used to stay in **Training Library → Plans**, marked as synced. Now it disappears the next time the Library refreshes, along with any tags or notes you gave it in CorosLink.
- **Short laps show the right time.** Laps under 100 seconds, such as interval rests and 400 m repeats, showed a hundred times too long (a 60 s rest read 1:40:00). Their pace and the dialog's pacing note were wrong too.
- On macOS, the **Import GPX** file picker in Route Studio opens attached to the CorosLink window. It could open behind the window, making the app look frozen.

## [0.1.57] - 2026-10-18

### Added

- **CorosLink in Portuguese.** Pick **Português** in the language menu or the welcome tour.
- **Align the date in Watch Faces.** Weekday, month and day each get left, centre or right alignment, like the number readouts. The text moves inside the template's box, so a left-aligned weekday starts at the same spot every day.
- **Chart pages in Watch Faces.** The layer list now groups metrics into **Fixed metrics**, **Selectable** and **Chart pages**. The chart inspector lists the pages **Back** cycles through, with the readouts and weather fields on each page. **Make fixed** turns a chart readout into an always-shown field with the same artwork. This hasn't been checked on a watch yet.

### Changed

- **Coach names your conversations.** After the first answer, Coach gives the conversation a short title instead of using your first question. The new title also shows in C-LINK.
- **A smaller download.** The installed app is about 300 MB smaller.
- Chart dates, weekdays and distances follow the app language.
- In Watch Faces, wind speed and direction count as chart-page fields, because the watch hides them on its daily-data pages. The preview draws the curve pages' horizon line and "now" dot in white, as the watch does.

### Fixed

- **intervals.icu import works again.** COROS retired an endpoint and every upload failed with "COROS STS request failed: 404". If your Training Hub session has expired, CorosLink now asks you to sign in again.
- Route Studio's panels no longer cover the Support dialog and other app windows, and **Share to phone** opens on top.
- On Windows, picking the watch's own map folder as the source is caught even when its capitalisation differs.
- Labels that stayed in English are now translated, and some Chinese translations that had the wrong meaning are corrected.
- Strength no longer shows "session s", and the races chart caption is spaced properly.
- The daily-data divider in the Watch Faces preview no longer shrinks under the time.

## [0.1.56] - 2026-10-17

### Added

- **Help test C-LINK on iPhone, and join the CorosLink Discord.** I'm building C-LINK, the iPhone app for CorosLink. After this update, a one-time note invites iPhone owners to join the [TestFlight beta](https://testflight.apple.com/join/CHeNwjVn) and everyone to join the [CorosLink Discord](https://discord.gg/3x9rErHyjR) for updates, support and feedback. Close it with **Maybe later**. If the welcome tour is open, the note waits for the next launch.
- **Support in the toolbar.** A new **Support** button next to **Buy me a coffee** opens the Discord and the iPhone beta, plus a link to report an issue on GitHub. Both links are also in **Help & links (?)** under a new **Community** group.

### Fixed

- The workout and plan cards Coach prepares through COROS (stats, destination notes and buttons) are now in French and Chinese instead of English.

## [0.1.55] - 2026-10-17

### Added

- **Coach from your iPhone.** **Remote access** in Coach settings pairs C-LINK, the iPhone app, with a QR code so you can chat with your Coach from the phone, pick up any conversation, delete conversations and choose the model. Pairing works on your home network out of the box. Turn on **Away from home** and sign in with your CorosLink website account to reach Coach from anywhere: CorosLink then sets up a private Cloudflare Tunnel for this computer (it asks before downloading Cloudflare's `cloudflared`). Your conversations travel through the tunnel to your computer, not through CorosLink's servers, and phone alerts carry no message text.
- **Bluetooth error reports that show where a connection failed.** When connecting, syncing a face or route, or any other watch transfer fails, **Copy error report** in **Settings → Error logs** now includes where it failed in the Bluetooth helper (with the Mac's Bluetooth error code), what the app was doing, and the last 40 Bluetooth events with their timings. Watch disconnects and helper crashes are recorded too, even when nothing was in progress. Like the rest of the report, it never includes keys, watch data or device identifiers.

### Changed

- **Activity duration and pace use moving time**, like the COROS app: pauses no longer slow your average pace or speed. The activity list, details, overview and Coach all use it. Activities synced before this update show elapsed time until they sync again.
- **The Coach workspace got a refresh.** A new conversation starts from a centred box that moves to the bottom when you send, switching conversations or opening a creation slides between views instead of cutting, and messages no longer show avatars. The conversation list and the creations panel run the full height of the window.
- Workouts and plans the Coach prepares through COROS's own tools show as full workout cards, with the structure bar, each step's target and intensity, and repeat groups, like a scheduled workout in the calendar. The creations list names them after the workout.
- The Coach knows today's date and time, so "tomorrow" and "next Monday" land on the right day.
- The Coach can read run power and cadence from your activities, and the model pickers show each model's version.
- In Watch Faces, the daily-data chart area (stress, stamina, steps, calories, elevation) previews as the readout pages the watch shows instead of a bar graph, and NOMAD keeps its chart heart rate when you export it.

### Fixed

- **Weather on faces that already have weather icons.** Exporting a face built on a template with its own weather icons, such as NOMAD, failed with "The replacement for watchface_240x240/weather/01.png must be a 41×41 PNG like the template's." It exports again, with Studio's weather icons.
- When the watch refuses to authenticate, the error report now says what the watch replied, along with its model and firmware.

## [0.1.54] - 2026-10-15

### Added

- **A brief and a debrief on every calendar workout.** Open a workout in the calendar to write a **brief** before it: a one-line goal, the things to watch for, and a fuel plan. Coach can write one too: tap **Ask Coach** on an empty brief, or ask in chat, and it lands on the workout with a Coach badge. After the session, the **debrief** asks how it felt on a five-step scale, lets you tick off each focus point as hit, partly or missed, and logs what you ate or drank, whether it was something new, and how it sat. A journal box takes the rest. Everything saves as you go, and stays on the workout when you drag it to another day. Workouts with notes get a small mark in the calendar. Coach reads your journal before advising on fueling or pacing, sees your recent debriefs and upcoming briefs, and can log a debrief from what you tell it in chat. Notes stay on this computer; nothing is sent to COROS.
- **Pinned coach charts that keep themselves current.** Charts Coach draws can now bind more than daily training metrics: hourly **stress, heart rate, blood oxygen and respiratory rate** from the watch over 1–7 days, plus daily **steps, calories and VO₂ max**, and the stat tiles above a chart can bind to a metric too (latest, average, min, max or sum, including current recovery). Every card shows whether it is **Live**, **Partly live** or a **Snapshot**, so you know before pinning whether it will update. Pinned charts refresh on the Training Hub on their own: when the page opens, after a hub refresh, when you come back to the app, and every 15 minutes while it stays open, with a "refreshed 5 min ago" stamp. Snapshot charts get a **Make live** button that opens Coach with a one-line request and the chart attached as a small **Pinned chart** chip, so Coach can rebuild it from your data. Remove the chip before sending if you change your mind.
- Pinning a chart adds the **Coach charts** section to your Training Hub dashboard if it isn't there yet, and the card says where the chart went. The section was opt-in before, so a first pin landed somewhere you couldn't see.

### Changed

- Pinning a chart with the same title as one already on the Training Hub updates that pin in place instead of adding a second copy. In Coach the button reads **Update pin** when that is what it will do, and Coach is told to reuse titles for charts you've pinned.
- The **Coach charts** widget can be resized like the other chart widgets, from Small to Full width and from mini to tall, so a pinned chart can sit beside another widget instead of always taking a full row. Shorter sizes shrink the plot and tiles and drop the notes.
- Pinned charts on the Training Hub lead with their own title. The "1 pinned chart" heading is gone, a lone chart is the widget itself rather than a card inside a card, and freshness and age share one small line ("Coach · Live · 5 min ago"). Refresh and Unpin are quiet icons; Make live keeps its label. The plot grows to fill the widget instead of leaving an empty band.

### Fixed

- **Bluetooth works on Windows.** Finding or connecting a watch with **Windows Bluetooth** failed every time with "System Bluetooth failed (ModuleNotFoundError)" since 0.1.52, because the Bluetooth parts bundled with the app didn't match the app's own Python. They do now, and a build that mixes them up again stops before it can ship.
- The Coach's **Coach creations** panel (wide windows) now also lists the workouts and plans the coach prepares through COROS's own tools, so it no longer stays hidden when the only thing to review is a **Review workout** card. Open an item for its details and **Save to COROS** from the panel, as with local drafts.
- In the paper theme, the training globe on Overview is a softly shaded off-white sphere instead of a flat grey ball.

## [0.1.53] - 2026-10-15

### Added

- **CorosLink in French and Simplified Chinese.** Pick **English**, **Français** or **简体中文** in **Settings → App language**. The whole app switches at once, menus and file dialogs included, without losing what you had open. The first launch follows your system language when it's one of these. Text you typed on your own watch faces stays as you wrote it.
- **A welcome tour.** The first time CorosLink opens, including the first launch after updating, a short tour says hello and asks for your language (English, French or Simplified Chinese, switching the whole tour as you pick), then walks through each part of the app, from Training Hub and Coach to planning, Strength, Watch Faces, Maps and Music, with a picture of each and where to find it in the sidebar. The last step picks dark or paper and your units, and offers to sign in to COROS or connect your watch. Leave with **Skip tour** or Esc at any point, and open it again from **Help & links → Take the tour**. Once you finish or skip it, it doesn't come back on its own.
- **Start a watch face from scratch.** Editable templates in Watch Faces have a **Start blank** button next to **Use this template**. It opens the template with nothing on the face and a black background, on the current and always-on displays alike. **Add the time** puts the template's hours and minutes back on both (in white when the template's own digits would vanish on black), or its analog hands on faces without digits. **Add** in the Layers panel offers every other part the template supports, from the date to weather and health data. **New watch face** now asks how to begin: **From a template** opens the editable templates, and **Start from scratch** goes straight to an empty face built on your watch's first digital template. The template still decides which watch data a face can show.
- **Send faces to your iPhone.** Studio's **Send to COROS** dialog adds **Send to iPhone**: **Show code** displays a QR code that C-LINK, the iPhone app, scans to fetch the face over your Wi-Fi network (Mac, Windows and Linux), and **AirDrop** hands it over without shared Wi-Fi (Mac). The face lands in C-LINK's My Faces, ready to install on your watch from the phone. Codes expire after ten minutes. With no shared Wi-Fi on Windows or Linux, join your iPhone's Personal Hotspot from the computer.
- **Strava gym sessions in Strength.** Connect Strava from Strength or **Settings → Accounts & API** with your own Strava API application's Client ID and Client Secret, then approve CorosLink in your browser. Weight Training, CrossFit, HIIT and Workout activities join the Strength history as a new **Strava** source and in **Combined**: copies of COROS or Hevy sessions gain your Strava notes, and sessions recorded only on Strava count toward sessions and time with their heart rate, calories and Relative Effort. Strava's API does not share the Exercises tab, so sets and reps still come from COROS or Hevy. Strava now requires a subscription for personal API applications.
- **Races in Training Hub.** A new **Races** tab keeps your official race results. Mark a run as a race from its details in Activities, confirm the runs CorosLink suggests (named like a race, or far quicker than your usual pace), or add races from before you had your watch. Enter chip times, placings and notes; results count over the official distance, not what the watch measured. Each distance charts your times with personal bests, **All** compares every race as a 5K equivalent using Riegel's formula, and **Compare** puts two races side by side with your training in the eight weeks before each. With Strava connected, **Import from Strava** brings in runs marked Race there, including races from before your COROS history.
- **Channels and time in zones in activity details.** Activities now chart every second the watch recorded: pace or speed, grade-adjusted pace, heart rate, cadence, power, stride length, ground contact, vertical oscillation and ratio, elevation and grade. Overlay a few channels on one chart or stack them in lanes, against time or distance, with adjustable smoothing. Hover to read every channel at once and see the spot on the route map; drag across the chart to get averages, distance and climb for that stretch and highlight it on the map; click a lap number to select the lap. Zoom with the handles under the chart or by pinching. Workouts shade their warm-up, work, recovery and cool-down steps, and stacked heart rate shows your zones. **Time in zones** breaks down heart rate (and pace, for runs) using COROS's own zone totals.
- **Route makeup in Route Studio.** Generated, drawn and sketched routes show how much of the distance is away from traffic and how much is paved (or unpaved, for trail routes) beside the elevation chart. Click it for the full breakdown by way type (sidewalk, path and trail, cycleway, quiet street, service road, parking and driveways, busy road) and by surface. Chips flag anything worth knowing before you head out: stretches through parking lots, busy roads without a sidewalk, long out-and-back sections, or a route built without CorosLink's athlete routing. Saved routes keep their breakdown.
- **Choose the surface.** Generate and Draw have a **Surface** choice: **Road**, **Mixed** or **Trail** for runs, walks and hikes, **Paved**, **Mixed** or **Gravel** for road rides, and **Mixed** or **Singletrack** for mountain biking. The **Elevation** choice (**Flatter** or **Hilly**) now changes the route too; before, the free routing engine ignored both.
- **Pick your loop.** Generated loops come with up to two alternatives on different streets, shown under **Generate route** as cards with each loop's outline, distance, climb, and how much is car-free and paved. Each alternative says what it does better than the best match, such as more car-free, flatter or more paved. Hover a card to see that loop on the map; click it to make it the saved route. The other loops stay faintly on the map for comparison.
- The Calendar's week summary breaks the week down by sport, with each sport's training load, time and distance next to what was planned.
- **Delete all** in Route Studio's saved routes clears every saved route at once, after asking.

### Changed

- **Overview is a morning brief.** The first page now opens on your training rather than your watch. Recovery and overnight vitals (resting heart rate, sleep HRV, VO₂max and last night's sleep) are each read against your own baseline, with their trend and a pill saying whether you're above, steady or below it; readings that haven't synced yet share one row with a way to connect them. Below that sit today's plan and your week from the COROS calendar, your latest activity with its route, race predictions for if you raced today, and shortcuts to the rest of the app. The watch, its connection and music share one panel that shows while a watch is connected. The training globe card, **Where you've been**, lists the places you've trained with totals for the period you pick.
- **Route Studio builds routes for training, not driving.** Runs, walks, hikes and rides now use CorosLink's own routing profiles on the free routing service. Parking lots, driveways and drive-throughs are a last resort, runners stay on sidewalks rather than the edge of busy roads, and quiet, green streets and paths win ties. Generated loops pass through the start instead of running out and back from it. CorosLink tries several loops, avoids ones that run up one side of a road and back down the other, and keeps the one closest to your distance; when the roads near you don't allow a clean loop of that length, it tells you how far off the closest one is. When the athlete profile can't be used, routes fall back to the standard profile and say so.
- **Records & PRs is a board in an arena.** The page is one graphite board instead of a grid of cards. Your running distances run along a single rail, from 1K to the marathon, lit gold up to the farthest distance you have raced and dotted beyond it, with the time, pace and date set under each marker and COROS's predicted time waiting at the distances you haven't run yet. Longest run, most elevation gain and every cycling, swimming and walking best are figures on the same grid, each saying how it compares: shorter periods against your all-time best, all-time bests against COROS's prediction, and how long a record has stood. **New PR** only marks records that are all-time bests. Behind the wreath, the header is a stage: floodlight rays, a fire line along its edge with embers and bursts of sparks, and the rail ignites marker by marker when you change the period. **The work behind them** and the milestones keep their place underneath. Motion follows your reduced-motion setting and pauses while the window is in the background.
- **Sleep HRV reads at a glance.** The card in Training Hub now leads with the night's HRV average and COROS's assessment, with a small gauge that places it against your normal range and baseline. Below that it shows the night's low and high (or the week's average, low and high), then the chart. When last night hasn't synced yet, **Today** shows your latest synced night and says so. When there's no data, the card shows a short note instead of COROS's full text report.

### Fixed

- Route Studio's descent on point-to-point routes no longer copies the ascent; it now reflects where the route ends.
- Route Studio no longer fails with a raw "403" when the free routing service asks apps to slow down. CorosLink paces its requests to stay under the limit, and says how long to wait if it's reached.
- Records & PRs showed the 12-week records under **Half year** and the half-year records under **12 weeks**. COROS race predictions also never reached the page, so unset distances had nothing to aim for.
- Deleting a native data layer, such as weekly running distance, on a recovered or converted face now removes it from the watch too; it used to disappear only in Studio. Layers added back from **Add** stay in the Layers list when hidden again.
- Official faces opened in Studio now keep their year, such as the "2026" beside the date on MULTIDATA RUN. **Year** appears in the Date group of the Layers panel. Reopen the face from the catalog to get it back.
- The sidebar logo's spinning sync arrows take far less work to draw while CorosLink syncs.

## [0.1.52] - 2026-10-12

### Added

- **Connect your watch over Bluetooth.** The watch button in the toolbar is now a menu that finds and connects your COROS watch with this computer's own Bluetooth, no cable or adapter needed. CorosLink authenticates with the watch using the account key from your COROS sign-in in **Watch Faces**; if you were already signed in, sign in once more to save it. Signing out keeps the key, and **Connection details** in the watch menu has a button to remove it. Tested on PACE Pro firmware 3.2008.0; other watches are in beta.
- **Install watch faces over Bluetooth** (Mac). Studio's **Send to COROS** dialog adds **Send to watch** and **Save BIN**, and Watch Faces has a new **On watch** tab that shows the watch's face slots. Install into an empty slot or replace a face, from a final DAT/ZIP that CorosLink compiles itself or from a compiled BIN.
- **Sync saved routes to the watch** over Bluetooth from Maps → Routes. CorosLink checks that the watch stored the route.
- **Wireless maps** in Maps: pick map areas on a grid, check their size, and the watch downloads them over its own Wi-Fi.
- **Send a message** to the watch from the watch menu; it appears as a notification (Mac).
- **Unlock followed playlists** in Spotify reads playlists you follow but don't own. It signs in once more as the Spotify desktop app, which Spotify doesn't officially support for other apps and may block.

### Changed

- Spotify now needs only your Spotify app's Client ID, no Client secret. Sign in to Spotify once more after updating.
- Watchmaker in Codex CLI mode makes images with Codex's own image generation and your CLI sign-in, so it no longer needs CorosLink's ChatGPT sign-in.
- Faces can be converted for another watch while signed out of COROS, to install over Bluetooth. Publishing or sharing a face still needs one converted while signed in.
- The ChatGPT and Spotify sign-in windows can be closed if the sign-in page shows an error, and a Spotify redirect URI error now says which URI to add to your Spotify app.

### Fixed

- The Local / OpenAI-compatible API settings now save hosted https endpoints, including ones with their own path prefix, and trim pasted `/chat/completions` or `/models` suffixes. Coach also picks up settings saved while it was in the background instead of writing the old ones back.
- Faces converted to a larger watch keep crisp digits and artwork instead of looking faded.

### Security

- Updated dependencies with known vulnerabilities, including the MCP SDK that Watchmaker and Coach use.

## [0.1.51] - 2026-10-03

### Fixed

- Recovered official faces with month names (JAN, FEB, …) no longer show two overlapping months from October on, such as "JAN DEC". Exports now keep the official month-label position, and month images run January to December the way the watch reads them. This also applies to month-name sets made or imported in Studio. Open an already-recovered face again from the catalog to pick up the fix.

## [0.1.50] - 2026-10-02

### Added

- **Native COROS Plan destinations** — Coach's plan confirmation card can now bundle a generated plan into one grouped native COROS Plan Library entry, optionally activated straight onto the Calendar, instead of only writing individual library/calendar entries. All six native plan write endpoints (`add`, `update`, `copy`, `delete`, `executeSubPlan`, `quitSubPlan`) are live-verified; see [`docs/coros-plan-write-api.md`](docs/coros-plan-write-api.md). If putting the plan on the Calendar fails partway, CorosLink only removes the new Plan once it has confirmed nothing was left on your Calendar.
- **Audiobooks** tab. Import a book and CorosLink converts it into MP3 parts the watch can play, split every 1–180 minutes or at the book's chapters, and copies them to the watch in order. Preview a book's length and chapters before converting, and browse public-domain LibriVox recordings in the **Free classics** shelf.
- Copy and paste workouts on the Calendar: hold Option (Ctrl on Windows and Linux) while dragging, use the copy and paste buttons in a day's header or the right-click menu, or press ⌘C / ⌘V. Copy a single workout, a whole day or a multi-selection, from past or future days.
- **Activity backup** filters by sport, date range, distance and duration, with a live count of what will download.

### Changed

- COROS MCP servers now connect with the COROS account CorosLink already knows. Your email is filled in on COROS's sign-in page, and European and Chinese accounts use their regional server without adding it by hand ([#128](https://github.com/JunAkerBuilds/CorosLink/issues/128)).
- The local activity index panel shows indexed count, cache size and last sync at a glance, with the index controls on one row.
- Account region pickers in **Gear** and **Watch Faces** use the app's own dropdown, with keyboard navigation and typeahead.

### Fixed

- Turning off **Download automatically** for app updates now stops downloads, including one already in progress.
- Watch faces with current temperature or wind but no visible weather icon now export the weather condition images the watch expects. Recovered charts keep their original alignment and background.
- Training Library adherence rows no longer show a stray "—" when a completed activity has no duration.

## [0.1.49] - 2026-09-27

### Changed

- **Minimum** and **Maximum temperature** now show as one reading in Studio, the way the watch draws them: the minimum, a "/", the maximum and one unit. The maximum follows the minimum, and moving either moves both. Restyle, replace or hide the "/" with the new **Min/max separator** component on Minimum temperature.

### Fixed

- Min/max temperature no longer shows on the watch as one run-together number such as "1327°C". The export now draws a visible separator between them.
- **Send to COROS** no longer fails with "does not contain one of the requested images" for templates that reference images they don't include, such as AROUND-based faces. The send preview lists those images instead.

## [0.1.48] - 2026-09-27

### Added

- Add **Weekday**, **Date month** and **Date day** to any watch face from Studio's **Add** menu, including faces whose template has no date, such as converted official faces. Month and day reuse the face's own digits. The weekday is drawn with a font you can change. Studio places them next to the face's existing date or below the time, and **Remove** takes them off again.
- Pick the PACE 4 Jakob Ingebrigtsen Edition from the template watch presets to browse its face catalog.

### Changed

- The **Add** menu lists face components in the same order on every face.

### Fixed

- Seconds and other layers that Studio added now stay off the watch when you hide them. The exported face previously still showed them.

## [0.1.47] - 2026-09-26

### Added

- Add **analog hands** to any watch face from Studio's **Add** menu, including DIY templates without hands. Watchmaker AI can add them too.
- Restore template layers you deleted, such as the time, date, fixed metrics and indicators, from **Add**, which now has **Time** and **Device** categories.
- Add a GitHub Sponsors link.

### Changed

- Restyle the Watch Faces hub to match the Faces website. Community shows each design once, with its variants on their own page, and theme listings load from cache before refreshing.
- Refresh the Training Hub personal records and race predictor.
- The send preview for a converted official face now draws its live data.

### Fixed

- Replaced analog hands now rotate around their pivot instead of spinning in place.
- Min/max temperature, humidity and UV now show on the watch when their icon is hidden. The export adds the invisible icon and separator that official faces include.
- Converted official faces with an auto-aligned clock, such as SATISFY, keep their time and their light background.
- Chart styles switched off in an official face (bar or line width 0) stay off after export.

## [0.1.46] - 2026-09-25

### Added

- Add **Seconds** to a watch face whose template has none, from **Add → Live data**. Studio reuses the template's minute digits, starts them at half size below the time, and lets you restyle, move, or remove them like any Seconds layer.

### Fixed

- Export a custom font or sprite sheet chosen for Seconds on templates that only have a single seconds digit, such as animated faces. The exported face previously kept the template's original seconds frames.

## [0.1.45] - 2026-09-24

### Added

- Choose which watch system languages show your designed weekday from the new **Watch languages** option in Studio's Export panel.
- Connect the local-model chat provider to OpenAI-compatible servers elsewhere on your network (private IPs, `.local`/`.lan` names, Tailscale), not just localhost. Pick **Other server URL…** in Local model settings when detection has found a localhost server. ([#126](https://github.com/JunAkerBuilds/CorosLink/issues/126))

### Changed

- Redesign Coach settings as a wider, smoked-glass dialog with a section rail, grouped provider cards, toggle switches, and side-by-side fields.
- Refresh the Overview weather card icons and the dashboard widget resize preview.
- Refresh the README with new light and dark screenshots.

### Fixed

- Remove the automatic PACE 3 month/day position swap added in v0.1.41, which could counteract COROS date preferences. Rebuilding marked older exports restores their authored positions.

## [0.1.44] - 2026-09-24

### Fixed

- Restore community watch-face downloads in Studio by accepting signed release links hosted by the community catalog, fixing the “redirected to an untrusted host” error.

## [0.1.43] - 2026-09-23

### Added

- Let Watchmaker AI create supported native fields even when absent from the starting watch face, including a calendar year with native digit export and date-driven preview.
- Edit workout calendar events in CorosLink and sync their all-day or timed schedules to linked Google and Apple calendars.
- Add a collapsible calendar event editor with duration presets, a time-zone selector, and unsaved-change controls.

### Fixed

- Keep the native calendar year visible when the selectable metric is hidden and preserve its editor position during export and reopening.
- Correct standard COROS battery previews and artwork labels to use charging at index 0 and 0–100% at indices 1–11.
- Allow failed calendar syncs to be retried without changing the event's saved times.
- Recover month labels when official faces such as LIMA HALF MARATHON store their position without rectangle dimensions, and map their images to the correct calendar months in the editor.
- Recover uncompressed backgrounds and thumbnails from official watch faces such as FOCUS and ENTHUSIASM.

### Changed

- Update website links to coroslink.com and remove website analytics.

## [0.1.42] - 2026-09-23

### Fixed

- Structured workouts now use kilometers for land-distance targets above 1,000 m, preventing the reported COROS iOS truncation to 1,000 m. The same correction applies when editing workouts and calculating repeat-group targets. Addresses [#124](https://github.com/JunAkerBuilds/CorosLink/issues/124).
- Calendar workout details keep their full button hit areas clickable when overlapping the window title bar, fixing unresponsive spots in Ask Coach, Edit, Remove, and Close.

## [0.1.41] - 2026-09-23

### Added

- Watchmaker AI in Watch Face Studio, using the local Codex CLI with saved conversations, image tools, and checks against design requirements.
- Portable font snapshots and improved editor placement guides, previews, and component artwork controls.
- PACE 4 Pro (COROS W337) device recognition and watch-face support, with native 466×466 AMOLED previews, conversion, and Current/Always-on exports.

### Changed

- The community watch-face gallery loads more faces automatically as you scroll, preserves loaded cards and watch selections, and lets you retry failed requests.
- Missing-font messages show the font name in quotes so it is easier to identify.

### Fixed

- PACE 3 watch-face exports compensate for the observed English month/day position reversal so the installed date layout matches the editor. Reopening newly exported faces preserves the intended editor positions.
- Watchmaker AI conversation saving and cancellation handle overlapping requests without stale updates or duplicate conversations.

## [0.1.40] - 2026-09-22

### Added

- Configure a personal CARTO basemap API key in Settings, with setup documentation.

### Changed

- Improved responsive dashboard sizing and training activity layouts.
- Centralized account and map API settings for easier configuration.

### Fixed

- Watch Face Studio can export added Bluetooth and Do Not Disturb indicators when the original template does not define their icon or position settings.

## [0.1.39] - 2026-09-21

### Added

- Customize the Training Hub with draggable, resizable widgets, a searchable widget library, saved layouts, undo, and reset. Health metrics, trend charts, and zone distributions can be arranged individually.
- Coach can prepare COROS workout actions for review in chat, with saved action history, stale-data checks, and protection against duplicate writes.
- Review strength workout edits before saving changes to sets, reps, targets, weights, and rest in library workouts and future calendar copies. External local AI clients can prepare the same reviews through the new Strength workouts MCP connection in Settings.

### Changed

- Refreshed training activity browsing, activity details, health insights, and chart layouts to adapt to dashboard card sizes.

### Fixed

- Weather can use a city-level location fallback when device location is unavailable or times out, while respecting location permission denial.
- Improved MCP authorization handling, tool discovery, and cleanup when disconnecting a server.
- Watch Face Studio now fits the dial preview to the available space when preview controls wrap.
- Update announcements now use the version’s full changelog notes instead of GitHub’s autogenerated comparison link. Release publication requires a nonempty changelog entry.

## [0.1.38] - 2026-09-21

### Fixed

- Community watch-face cards and details now let you select a watch type and open the matching package in Studio. Changing the top Watch model filter resets card selections to that model, with individual overrides still available.

## [0.1.37] - 2026-09-20

### Added

- Coach can now draw charts on request with a new `render_chart` tool: up to six series bound to daily metrics (training load, HRV vs baseline, resting HR, sleep score and duration, RPE load, load ratio, stamina) over a 7–90 day window, or inline values for derived series, with shaded training blocks, summary tiles, dual axes, and a footnote. Charts render inline in the chat and persist in history.
- Pin any coach chart to the Training Hub. Metric-bound charts refresh with live data on open and on every hub refresh; a Refresh/Unpin control lives on each card.
- `get_fitness_trends` accepts a `days` window (7–90, default 7), includes sleep score and duration, and appends weekly averages for windows longer than two weeks.
- Local FIT analysis for the Coach: a dependency-free FIT decoder and a local activity index (SQLite + cached `.fit` files under the app data folder) back six new tools — `get_activity_splits`, `get_power_curve`, `get_best_efforts`, `find_similar_routes`, `compare_activities`, and `sync_activity_index`. Splits, aerobic decoupling, normalized power, power curves with an FTP estimate, best efforts inside any activity, GPS route fingerprints, and checkpoint-by-checkpoint comparisons are computed on this computer with no daily file limits; only derived numbers reach the model.
- Data page: a Local activity index panel to index the last 90 days, the last year, or the full history in the background, with progress, cancel, cache size, and last-sync time. The cache also appears under Settings storage locations.
- The Claude Code "Full activity files" permission is now live and gates the local FIT tools.
- Watch Face Studio can browse the artwork inside every official COROS face: an **Official** entry in the Add menu, an **Official COROS font** source in the Custom PNG font panel, and **Official** buttons next to template images and battery sprite folders open a library of digit fonts, battery states, weather glyphs, icons and backgrounds unpacked from the official catalog. The library is prebuilt and hosted: the app downloads a small per-model index and fetches previews and frames only as you browse and pick, caching them under the app data folder. When the hosted library is unreachable the app builds it locally from the catalog with your signed-in COROS account instead. Identical sets are deduplicated and every set is grouped by what the source face used it for.

### Changed

- Coach-requested charts are shown even when the "show charts and activity visuals" setting is off; that toggle now only hides automatic visuals.
- The Fitness trends chat card shows the actual window length instead of a fixed "Last 7 days".

### Fixed

- Opening the official DIGITAL face in Studio now recovers its hour, minute and seconds digits. The face stores its normal-mode clock fonts with bitmap encoding `0x3002` (same frames as `0x2002` plus a flag bit), which the decoder had skipped, leaving only the colon.
- Official-face recovery no longer drops an element just because its image block carries a header the scanner has not met: any block a layout pointer references is admitted once every frame decodes to its declared size, and elements that still cannot be decoded are counted in the "Opened an editable copy" message instead of vanishing. This also recovers TWILIGHT's Exercise icon (uncompressed RGB888) and the seconds hand on the MIP NOMAD faces.
- Automatic watch detection now recognizes APEX 4 volumes labeled `APEX 4 42MM` or `APEX 4 46MM`, accepts recognized new watches before their media folders exist, and preserves the watch's `Map` folder casing for installs.

## [0.1.36] - 2026-09-19

### Added

- Recover official COROS compiled watch faces into Watch Face Studio and export edited designs back to the watch. The decoder now handles 260px MIP and 416px AMOLED layouts, indexed, RGBA, and MIP bitmap frames, and more native fields including barometer, sunrise/sunset, sleep, and today's and this week's run, swim, and bike metrics.
- Added live sprite previews for template PNG sets, state folders, and raster-font glyphs, plus number alignment controls and a selectable-metric asset inspector.

### Changed

- Recovered official faces convert by baking the final scene for the destination watch, so they open cleanly as a fresh starter instead of carrying a non-native scene into an 800px master.
- Distributable watch-face packages are standardized to match the website validator, stripping recovery blobs and non-standard entries while preserving the editable asset tree.

### Fixed

- Preserved a starter archive's own weather and native-data sprites during recovery and conversion instead of replacing them with generated defaults.
- Kept template previews stable while editing a design, and hid selectable control-slot icons from the layer list where they are edited in the metric panel.

## [0.1.35] - 2026-09-16

### Added

- Customizable timed workout events for Google and Apple Calendar.
- Native watch-face weather, astronomy, health, and training fields with default assets, simulation controls, and MCP editing support.

### Changed

- Improved account setup navigation and the watch-face layer picker.

### Fixed

- Automatic watch-drive detection now requires a recognized volume label.
- Saved Routes now pages through 20 lightweight summaries at a time and loads geometry only for the selected preview, keeping large route libraries accessible without loading every track on each refresh.

## [0.1.34] - 2026-09-15

### Added

- **Copyable error reports** — Settings → Error logs now provides local error history, report previews, copy, refresh, and clear controls. Reports include app/system versions, timestamps, and underlying network errors to help diagnose failures such as COROS mobile sign-in. Common credentials and personal details are redacted before saving; logs are bounded to 200 errors, seven days, and 512 KB ([usage guide](docs/error-logs.md)).
- **Multi-select GPX import** — Route Studio's Import GPX dialog accepts multiple files in one selection; a bad file is reported without blocking the rest ([#116](https://github.com/JunAkerBuilds/CorosLink/pull/116)).

### Changed

- Refreshed Training Hub summary cards, activity tables, chart styling, and sleep presentation. Sleep-duration summaries preserve missing nights and compare complete seven-day periods.
- Consolidated Google and Apple Calendar connection controls in Settings and added clearer Sync now, Syncing, and Synced states in Calendar.

### Fixed

- Fixed iCloud calendar reads rejected with HTTP 412, skipped collection metadata safely, and retried concurrent event updates against the latest ETag while preserving unrelated events.
- Calendar sync status now tracks pending CorosLink schedule changes across views and app restarts.
- Watch-face AOD previews now use the watch's black background and apply export-compatible edge cleanup. Disabling AM/PM also clears stale references across resolutions.
- Improved watch-face click/drag handling and protected unsaved designs when opening community faces from website links. Same-document and subframe navigation no longer interrupts the handoff.
- Saved Routes now includes the full library after large GPX imports. Imports preserve long titles, remove incomplete saves, and show each failed file's reason alongside successful imports.

## [0.1.33] - 2026-09-13

### Added

- **Watch-face automation for external AI clients** — enable the local MCP connection in Settings → External AI to create and edit watch faces in the live Studio, import artwork and raster fonts, arrange layers, preview Current/AOD modes, validate, save, and export. Command batches support undo/redo and reject stale edits ([#117](https://github.com/JunAkerBuilds/CorosLink/pull/117)).
- **Compiled watch-face export preview** — inspect the generated archive at native resolution with Current/AOD and sample-value controls, plus clipping and overlap diagnostics before export or COROS transfer.

### Changed

- Refreshed the desktop interface, navigation, toolbars, activity globe, and Coach composer and suggestions, with updated CorosLink branding and app icons ([#115](https://github.com/JunAkerBuilds/CorosLink/pull/115), [#117](https://github.com/JunAkerBuilds/CorosLink/pull/117)).
- Improved training-plan library cards, sport badges, weekly load previews, filters, result counts, and comparison guidance.
- Refined Watch Face Studio editing, layout and alignment controls, raster-font height and baseline controls, and quick-start guidance.

### Fixed

- Preserved raster-glyph pixels when changing spacing, corrected exported text bounds, and included directly referenced numbered PNG icons in compiled previews.
- Removed Markdown formatting from Coach history snippets and corrected the update-control alignment in the collapsed sidebar.
- Clarified that activity backups cover activities synced to COROS Training Hub, and added COROS sync troubleshooting guidance on the Data page, including before sign-in. Recovering recordings stored only on the watch still requires the COROS phone app or support ([#107](https://github.com/JunAkerBuilds/CorosLink/issues/107)).

## [0.1.32] - 2026-09-05

### Fixed

- Fixed Watch Face Studio exports failing with “The watch-face archive contains too many files.” Increased the file allowance and removed unused generated sprites while preserving current and always-on display assets ([#112](https://github.com/JunAkerBuilds/CorosLink/issues/112)).
- Fixed ordinary watch-face DAT/ZIP imports incorrectly hitting the smaller editable-project package limit.
- Cleared stale Studio error messages on retry and successful exports, and prevented rejected builds from leaving invalid archive files behind.

## [0.1.31] - 2026-09-04

### Added

- **Custom Coach instructions** — save goals, training preferences, equipment, and tone across AI providers, and view the built-in Coach instructions in settings. Default tool, confirmation, and data-accuracy rules remain in effect.
- **Google and Apple Calendar sync** — sync scheduled COROS workouts to a selected Google or iCloud calendar, with automatic updates and connection controls in Calendar and Settings. Google requires OAuth app setup; iCloud requires an app-specific password.

### Fixed

- Improved COROS sign-in compatibility and account integration handling.
- Removing the built-in COROS MCP connection now clears its saved credentials, including legacy credentials.

## [0.1.29] - 2026-08-24

### Added

- **OpenRouter Coach provider** — use an encrypted, locally stored OpenRouter API key with model selection, tool-capable model discovery, connection testing, streaming responses, and COROS-aware Coach tools.

### Fixed

- Updated the bundled `yt-dlp` release to 2026.08.19, restoring YouTube and YouTube Music audio downloads affected by YouTube's `android_vr` HTTP 403 change.

## [0.1.28] - 2026-08-06

### Fixed

- Multi-workout Coach drafts now save as grouped, editable CorosLink training plans by default; saving their workouts individually to COROS or adding them directly to Calendar remains explicit ([#104](https://github.com/JunAkerBuilds/CorosLink/pull/104)).

## [0.1.27] - 2026-08-01

### Added

- **Standalone Coach workout drafts** — draft, review, edit, and save a single workout (not only multi-workout plans), with COROS exercise catalog search, token-aware matching, and stricter Strength/HYROX validation; draft sources persist and restore across chat history ([#103](https://github.com/JunAkerBuilds/CorosLink/pull/103))
- **Chat model selection** — pick provider/model for supported backends, with settings persisted across sessions ([#102](https://github.com/JunAkerBuilds/CorosLink/pull/102))
- **Remembered view preferences** — analytics ranges/metrics, tabs, filters, sorting, layouts, map layers, calendar mode, library views, and watch-face catalog filters survive navigation and restart ([#102](https://github.com/JunAkerBuilds/CorosLink/pull/102))

### Changed

- **Training dashboard insights** — richer trend charts, sleep summaries, chart colors/tooltips, empty states, and responsive layout; smoother activity-globe zoom ([#102](https://github.com/JunAkerBuilds/CorosLink/pull/102))
- **Coach and calendar navigation** — clearer plan/workout review, sidebar/history flow, draft cards, response controls, and editor layouts; broader workout upload destinations and strength/recovery editing ([#102](https://github.com/JunAkerBuilds/CorosLink/pull/102), [#103](https://github.com/JunAkerBuilds/CorosLink/pull/103))
- Select menus, map recents, and related chrome polish ([#102](https://github.com/JunAkerBuilds/CorosLink/pull/102))

### Fixed

- Generated-plan calendar installs now respect the selected metric/imperial unit system; existing linked workouts keep their saved units ([#102](https://github.com/JunAkerBuilds/CorosLink/pull/102))

## [0.1.26] - 2026-07-30

### Added

- **Media library storage and sync feedback** — the watch panel shows a capacity meter with how much of the watch's storage is in use, the connector between the two panels reports its own state (disconnected, syncing, pending, all synced) and animates while a transfer batch runs, and local tracks carry a compact synced/pending dot instead of a status badge
- **Workout tiles show their shape** — every workout in the Training Library draws its step structure as a comb sized by step duration, alongside a training-load meter relative to the heaviest workout in the library and how long ago the workout was last scheduled. Step structure is fetched only as tiles scroll into view, a few at a time, so browsing the library costs a handful of requests rather than one per workout
- **Gear management** (developer builds only) — read and add COROS activity gear (shoes and bikes) from the account, behind the Dev view toggle while the undocumented mobile endpoints are verified

### Changed

- **One sport identity across the Training Library** — all nine COROS sports get their own colour and icon, so swim, XC ski, the two climbing sports, and HYROX no longer share the generic "other" teal; plan cards and rows take an accent from their dominant sport and show their sport mix as dots. Sports covered by Settings → Activity colors still follow the customized colours
- **Consistent dropdowns throughout the app** — native `<select>` controls in the workout builder, plan editor, and strength step editor are replaced with the app's own dropdown, which renders in a portal so long menus are no longer clipped by the dialog around them, flips above the trigger when there is no room below, and supports type-ahead
- **Media library layout** — transfer actions moved next to the filters, bulk actions float over the track list as a dismissable bar rather than pushing the rows down, and the redundant "selected only" filter on the watch panel is gone
- **Strength attribution is honest about Full Body sets** — COROS records unstructured strength segments only as "Full Body", which names no specific muscle. Those sets are no longer spread across chest, lats, quads, and glutes as if they were measured; they are counted separately and explained on the page, and the muscle map stays neutral when nothing in the window can be attributed
- The ChatGPT account email is no longer displayed in the Coach header or settings panel

### Fixed

- The media library's sync indicator now reports "Syncing…" while a transfer is in flight instead of continuing to show the pending count

## [0.1.25] - 2026-07-30

### Added

- **Training Library** — a dedicated tab for reusable training: search, filter, sort, preview, create, edit, duplicate, tag, collect, export, schedule, and delete COROS Workout Library workouts; build grouped multi-week plans by dragging workouts across days and a holding area, with rest days, phases, recovery weeks, start-date shifting, and undo/redo; keep local templates and collections; and compare two or three plans by duration, distance, training load, strength sets, sport/intensity mix, weekly progression, peak week, taper, shared workouts, and scheduling conflicts. Native COROS plan discovery and detail reads are live and cached; native grouped-plan writes stay visibly gated until the undocumented contract can be verified (see [architecture notes](docs/training-library-architecture.md))
- **AI training plans** — describe a goal, length, weekly availability, sports, and constraints, and Coach drafts a complete plan straight into the library, ready to review, edit workout by workout, and schedule
- **Plan adherence** — scheduled workouts are paired with completed activities by confidence score, with manual correction, skipped/missed/partial states, rescheduling, and planned-versus-completed metrics
- **Hevy strength sync** — connect a Hevy API key from the Strength tab to merge Hevy workouts into your strength history; sessions logged in both apps are de-duplicated, warmup sets are optional, and disconnecting erases the cached Hevy data from this device
- **Exercise Explorer** — open any lift for its full history: every set, per-session PRs, best sets by rep range, estimated one-rep-max progression, and volume over time ([#91](https://github.com/JunAkerBuilds/CorosLink/pull/91))
- **Coach follow-up questions** — instead of guessing, Coach can ask one clarifying question with two to five tappable answers; a typed reply still works, and the question card survives a restart

### Changed

- **Multi-sport Coach plans** — Coach now uses the athlete's recent activity mix and complete schedule to create adaptive plans across all nine supported COROS workout sports instead of defaulting to running ([#90](https://github.com/JunAkerBuilds/CorosLink/pull/90))
- **Destination-aware plan confirmation** — before anything is uploaded, Coach's confirmation card shows the destination (Workout Library, Calendar, local template, COROS Plan Library, or plan plus calendar) along with the weeks, workouts, sports, start date, conflicts, and every remote write it will make; Coach's own tools can draft a plan but can never upload one
- **Strength view redesign** — reworked layout and charts, a refined muscle mannequin on roughly 30% smaller anatomy assets, and a weekly chart that plots sets alongside weight lifted ([#91](https://github.com/JunAkerBuilds/CorosLink/pull/91))
- **Workout builder and activity logging redesign** — restructured movement, prescription, load, and rest editing, exercise demonstration clips showing which muscles each movement trains, and a clearer manual activity form
- Strength volume reads in full words ("1.2 tonnes" rather than "1.2t")
- Activity queries above the COROS 100-per-page limit are now split across multiple requests and stitched back together
- A Donate button in the header, for anyone who wants to support the project

### Fixed

- Coach plan uploads now preserve each workout's sport and sport options instead of treating non-running workouts as Run
- Strength and HYROX plan drafts now resolve harmless exercise-name variants automatically and feed genuine COROS catalog ambiguities back to Coach for same-response correction before preview or upload
- The workout editor opened from a training plan is no longer cropped by the dialog around it

## [0.1.24] - 2026-07-28

### Added

- **Strength tab** — a dedicated view for resistance training, built around a rotatable 3D muscle mannequin that shades each muscle by how hard you have worked it, with per-muscle set/volume/time breakdowns, weekly volume trends, push/pull/legs/core balance, estimated one-rep-max progression, and recent session history ([#84](https://github.com/JunAkerBuilds/CorosLink/pull/84))
- **Imperial units** — a Metric/Imperial switch in Settings that converts distance, elevation, pace, and weight throughout the app ([#88](https://github.com/JunAkerBuilds/CorosLink/pull/88))
- **Full-sport workout intensity** — the workout builder now covers all nine COROS sports (Run, Trail Run, Bike, Pool Swim, Strength, Indoor Climb, Bouldering, XC Ski, and HYROX), each with its own step kinds, targets, and intensity presets ([#86](https://github.com/JunAkerBuilds/CorosLink/pull/86), [#87](https://github.com/JunAkerBuilds/CorosLink/pull/87))
- Scheduled workout detail view on the calendar, showing a workout's full step structure before it is sent to the watch
- Searchable exercise picker when building strength workouts
- Dev view can preview the Strength tab against a generated sample history, so the page can be worked on without a populated COROS account

### Changed

- **Watch Face Studio panels redesigned** — reworked Layers and Properties panels ([#82](https://github.com/JunAkerBuilds/CorosLink/pull/82))
- Workout builder polish — step previews and reordering, a faster quick-workout flow, and COROS exercise media in the exercise list

### Fixed

- Combined playlist retry and watch sync ([#81](https://github.com/JunAkerBuilds/CorosLink/pull/81))
- Sparse watch face templates could not add fixed metrics ([#83](https://github.com/JunAkerBuilds/CorosLink/pull/83))
- Watch face image imports no longer lose their native size
- Auto-update no longer leaves the downloaded installer in the updater cache after installing it, which duplicated roughly 100MB per release on Windows ([#33](https://github.com/JunAkerBuilds/CorosLink/issues/33))

## [0.1.23] - 2026-07-22

### Changed

- **Watch Face Studio creation flow** — clearer create/import UX and Studio UI polish ([#79](https://github.com/JunAkerBuilds/CorosLink/pull/79))
- **Watch Studio metrics and controls** — improved metric editing controls and related Studio UI ([#80](https://github.com/JunAkerBuilds/CorosLink/pull/80))

## [0.1.22] - 2026-07-22

### Added

- **Calendar workout drag and drop** — drag scheduled workouts between days on the Training Hub calendar
- **Cross-watch face conversion** — convert watch faces between supported COROS models in Watch Face Studio ([#77](https://github.com/JunAkerBuilds/CorosLink/pull/77))

### Fixed

- Combined playlist downloads now detect completed temporary MP3s reliably, preserve actionable download errors, and resume retries from cached tracks instead of downloading the whole playlist again ([#76](https://github.com/JunAkerBuilds/CorosLink/pull/76))
- Sleep window display parsing and formatting in Training Hub ([#78](https://github.com/JunAkerBuilds/CorosLink/pull/78))

## [0.1.21] - 2026-07-21

### Added

- **End-to-end COROS workout editing** — edit scheduled/library workouts in Training Hub ([#75](https://github.com/JunAkerBuilds/CorosLink/pull/75))
- **COROS two-factor login** — 2FA support for COROS sign-in
- **Native calorie/exercise progress arcs** — parse, edit, preview, and export kcal & exercise progress arcs/bars in Watch Face Studio ([#74](https://github.com/JunAkerBuilds/CorosLink/pull/74))
- **Coach load & open workout targets** — targetType load (6) and open/manual-end (1) ([#73](https://github.com/JunAkerBuilds/CorosLink/pull/73))
- **Combined downloads** — unified download flow plus Watch Studio improvements

### Changed

- Smoother Training Hub animations (heatmap / recovery / VO2 widgets)
- Progress-arc editing uses overlay rendering (no full recomposite on every edit)

### Fixed

- Coach-created run distance showing as Volume `--` on calendar ([#73](https://github.com/JunAkerBuilds/CorosLink/pull/73))
- Watchface progress-arc preview orientation (canvas vs COROS clock convention) ([#74](https://github.com/JunAkerBuilds/CorosLink/pull/74))

## [0.1.20] - 2026-07-20

### Added

- **Community watch face browsing** — Browse tab backed by the CorosLink Watchfaces catalog API, secure download/verify/import of reviewed packages, and `coroslink://watchfaces/<slug>` deep links ([#66](https://github.com/JunAkerBuilds/CorosLink/pull/66))
- **Proportional dimension resizing** — resize watchface layers while preserving aspect ratio in the Watch Face editor

### Changed

- Watchface Studio and app loading polish
- Standalone Bluetooth and Do Not Disturb status assets available even when a template omits them
- Release notes render supported HTML safely

### Fixed

- Watchface exports no longer leave blank Battery selector control declarations
- COROS sport-type mappings and mixed-unit activity timestamps

## [0.1.19] - 2026-07-19

### Added

- **Configurable MCP server registry** — add, edit, and connect multiple MCP servers for in-app Coach chat, with a Settings panel, per-server secret keys, built-in COROS seed, Freddy/Strava presets, and chat tools aggregated/routed across all connected servers ([#56](https://github.com/JunAkerBuilds/CorosLink/pull/56))
- **RPE Load Profile** — RPE (Foster session-RPE) load distribution shown in a dedicated Load Profile section of Training Hub ([#58](https://github.com/JunAkerBuilds/CorosLink/pull/58))
- **Watch Face editor groups, effects & transform tools** — group layers, apply effects, and use transform tools in the watchface editor ([#60](https://github.com/JunAkerBuilds/CorosLink/pull/60))
- **Watch Face stroke & inspector controls** — per-layer strokes, an inspector panel, and layer opacity ([#65](https://github.com/JunAkerBuilds/CorosLink/pull/65))
- **PACE 4 watchface exports & always-on editing** — full always-on (AOD) watchface editing, PACE 4 export support, month-label sprites, native-size date sprites, and template overrides ([#64](https://github.com/JunAkerBuilds/CorosLink/pull/64))
- **Retraced route sections** — highlight and label retraced sections in Route Studio ([#38](https://github.com/JunAkerBuilds/CorosLink/pull/38), [#63](https://github.com/JunAkerBuilds/CorosLink/pull/63))
- **Remember COROS credentials across services** — persist sign-in across connected services

### Changed

- Watch Face editor polish — redesigned panel headers and editor chrome, reorganized artwork layers (background first), authored layer controls, and removal of the watchface scale limit ([#61](https://github.com/JunAkerBuilds/CorosLink/pull/61))
- Route Studio interface refinements
- README updated with the new domain and documentation link ([#54](https://github.com/JunAkerBuilds/CorosLink/pull/54))

### Fixed

- Always-on (AOD) outlines are now watch-safe
- Watchface font spacing, text bounds, font resets, and sprite bounds/imports/scaling
- Background no longer shifts during layer drag; selector drag layering
- Watchface panels render correctly in light mode
- PACE 4 firmware profile and export finalization
- Route waypoint layering ([#37](https://github.com/JunAkerBuilds/CorosLink/pull/37))
- MCP registry lifecycle/settings hardening; reconnect all authorized MCP servers (not just COROS) on startup
- A bad dock icon no longer aborts app startup

## [0.1.18] - 2026-07-15

### Added

- **RPE (Foster session-RPE) load** — Training Hub heatmap TL/RPE toggle, RPE trend chart, and rate-limited backfill with live progress ([#55](https://github.com/JunAkerBuilds/CorosLink/pull/55))
- **Per-sport activity colors** — color the load heatmap and calendar by sport (multi-sport pie days); customizable sport colors in settings ([#48](https://github.com/JunAkerBuilds/CorosLink/pull/48))
- **Training map globe** — overhauled activity globe with refined visualization, geography worker, and persisted geo cache ([#47](https://github.com/JunAkerBuilds/CorosLink/pull/47))
- **Watch Face Studio** — export/import editable projects; sprite resize/rotate; battery scaling and seconds time customization; auto-aligned watchface time; scoped asset editing ([#51](https://github.com/JunAkerBuilds/CorosLink/pull/51), [#52](https://github.com/JunAkerBuilds/CorosLink/pull/52))
- **Update changelog prompt** — one-time update window with release notes, explicit update confirmation, and per-version dismissal when choosing **Not now**; covers every newer release when updating across versions ([#50](https://github.com/JunAkerBuilds/CorosLink/pull/50))
- **Animated supporter plaques** on the marketing website hero ([#53](https://github.com/JunAkerBuilds/CorosLink/pull/53))
- Development-only **Test update** control for previewing the update prompt without downloading or restarting

### Changed

- Watch Face Studio editing polish (AM/PM preview, device-targeted exports, MIP always-on guidance)
- Supporter plaque styling (gold glow and name fitting) on the website

### Fixed

- Watch Face Studio firmware type is taken from the connected watch instead of a hardcoded value, so template browse and exports target the correct device ([#51](https://github.com/JunAkerBuilds/CorosLink/pull/51))
- Load-heatmap streak no longer resets to 0 on an untrained today ([#49](https://github.com/JunAkerBuilds/CorosLink/pull/49))
- Choosing **Not now** no longer allows a downloaded update to install silently when CorosLink quits

## [0.1.17] - 2026-07-13

### Added

- **Watch Faces hub** — create and publish custom COROS watchfaces from desktop (theme browser, digit/theme studio, persistent projects, official template catalog) ([#46](https://github.com/JunAkerBuilds/CorosLink/pull/46))
- **Watchface editor (beta)** — Figma-style 3-pane layer editor with background canvas, local fonts, sprite tinting, weather/temperature controls, and AM/PM customization
- **Battery history & device info** — Bluetooth battery history and device details in the Watch Faces area
- **Legacy 614A carrier editor** and **raw watchface installer** for advanced/legacy workflows
- **Strength activity detail** — summary and exercise table with resolved exercise names in Training Hub ([#44](https://github.com/JunAkerBuilds/CorosLink/pull/44))
- **Claude Code chat provider** — use Claude Code for Coach, with model selection and extended thinking ([#43](https://github.com/JunAkerBuilds/CorosLink/pull/43))
- **Apple Podcasts** — search the public catalogue or paste a show link; progressive RSS episode loading and MP3 downloads ([#42](https://github.com/JunAkerBuilds/CorosLink/pull/42))
- **Visit heatmap globe** — activity visit density on the Overview globe with street-level heatmap drill-down

### Changed

- Watch face hub and studio UI redesign; improved color management and mobile sign-in flow for watchface publish
- OAuth connection hardening (single-flight guard) used by media provider logins

### Fixed

- Watchface mobile login for EU/CN accounts via region selector ([#45](https://github.com/JunAkerBuilds/CorosLink/pull/45))
- Personal record type mappings and display order
- Selector icon export origin rebase for non-negative coordinates

## [0.1.16] - 2026-07-10

### Added

- **Push activities to COROS** — import from intervals.icu and add manual activities from Training Hub ([#36](https://github.com/JunAkerBuilds/CorosLink/pull/36))
- **Settings view** — app version, runtime info, update controls, and quick links to docs, issues, and support
- **Data page** — dedicated page for data/import tools (moved out of Training Hub)
- **Apex and Pace 2** watch model support on the dashboard
- **Personal records** — 15K, 10K, 3 Mile, and 5 Mile distance types
- **COROS sport type resolution** — richer activity type labels from COROS data
- **Spotify OAuth setup** — redesigned connection UI with step-by-step guide
- **Route Studio** — use device geolocation as the route start point
- **Download deduplication** — skip items already present in the media library
- **macOS code signing and notarization** — signed, notarized DMG builds in CI (enables reliable in-app auto-update on macOS)

### Changed

- Website SEO and download page improvements
- Training Hub layout polish after moving data tools to the Data page

### Fixed

- High idle CPU usage from repaint-heavy animations and background polling
- YouTube webview polling while the tab is hidden
- COROS MCP OAuth token binding URL (`mcp.coros.com` → `mcpus.coros.com`)
- Personal record display — only show supported distance types; legacy payload compatibility
- COROS activity upload reliability — STS credential handling, duration matching, TCX extensions, duplicate re-import prevention

## [0.1.15] - 2026-07-07

### Added

- **Training Calendar** — new Calendar tab with month/week views; scheduled workouts and completed activities on the same grid; drag-and-drop to reschedule future workouts; add/delete workouts; week stats; **Ask Coach** handoff from a day or week
- **Sleep summary in Training Hub** — nightly sleep score, duration, and stage breakdown (deep/light/REM/awake) from COROS MCP data
- **Daily health metrics** — steps and calories tiles in Training Hub summary, sourced from COROS daily health data
- **Startup default view** — choose which tab opens on launch (Overview, Media, Maps, Training Hub, Calendar, or Coach) from the header settings menu

### Changed

- Tighter app layout spacing across primary views
- Updated Training Hub screenshot in docs

### Fixed

- COROS sleep data parsing — correct stage percentages and durations from MCP responses ([#28](https://github.com/JunAkerBuilds/CorosLink/pull/28))
- Sleep stage bar contrast in light (Paper) theme
- Route Studio location search — geocoding/search reliability in the route builder

## [0.1.14] - 2026-07-06

### Added

- **Paper light theme** — switch between dark and light UI from the header; window chrome and fullscreen layout follow the active theme
- **Floating glass sidebar** — replaces header tabs with a collapsible sidebar for primary navigation
- **Route Studio overhaul** — keyless routing, custom draw tool, Explore map layer, route sketch mode, and GPX import
- **Bulk activity backup** — export multiple Training Hub activities at once
- **Media library avatars** — playlist and source artwork in the media library
- **Coach chat UI** — history sidebar, settings modal, and rich response cards
- **Updates menu** — labeled **Updates** button in the header with check, download, and install actions plus auto-check/auto-download preferences (visible in dev builds too)
- Hero artwork for **Vertix 2** and **Vertix 2S** on the dashboard when connected
- Live GitHub stars and an expanded Buy Me a Coffee section on the marketing website

### Changed

- Route line styling so routes stand out on every base map
- Provider switcher with animated indicator and icons
- Apple Music playlist list now shows track counts

### Fixed

- Vertix 2, Vertix 2S, and Apex 2 Pro no longer misidentified as Pace Pro when connected over USB
- COROS Training Hub re-auth race; added a **Reconnect** action when the session expires

## [0.1.13] - 2026-07-03

### Added

- **Training coach chatbot** — ask training questions in a new Coach tab with streaming answers grounded in your COROS data (recent activities, dashboard metrics, upcoming workouts)
- **ChatGPT sign-in** — connect with your OpenAI account for cloud coaching; supports tool use against COROS Training Hub data via MCP
- **Local LLM support** — run coaching offline with Ollama or LM Studio (auto-detect, connection test, optional tool use)
- **Workout plan tools** — the coach can draft multi-day training plans, preview them in chat, upload to COROS, list scheduled workouts, and delete workouts with confirmation cards
- **Chat history** — per-provider conversation persistence across app restarts
- **In-app Apple Music sign-in** — automatic amp-api header capture replaces manual DevTools paste
- **In-app YouTube Music sign-in** — automatic header capture for playlist and liked-song sync
- **Resources menu** — quick links to docs, community, and support from the header
- Improved **Training Hub activity exports** — FIT download from the activity table and latest-activity export from chat

### Changed

- Redesigned marketing website with Tailwind v4 and refactored components

### Removed

- GitHub Pages website build and deployment (site is hosted on Vercel; removed `.nojekyll` and disabled the Pages site on the repository)

### Fixed

- macOS DMG installer window restores the drag-to-Applications layout on recent macOS releases by shipping a custom PNG background instead of the default electron-builder TIFF

## [0.1.12] - 2026-07-02

### Added

- **Remember COROS credentials** — an opt-in "Remember me" toggle on the Training Hub login stores your credentials with OS-native encryption (Keychain / DPAPI / libsecret) so CorosLink signs back in automatically when the COROS session token expires, instead of prompting for email and password again (#4)
- **Update preferences** — a settings menu next to the version chip to toggle automatic update checks and automatic downloads. With auto-download off, CorosLink surfaces a **Download** button so you choose when to fetch an available update (#2)

### Fixed

- Training Hub load heatmap tooltip no longer truncated by the scroll container; it now renders fully above the top-row cells (#1)

## [0.1.11] - 2026-06-30

### Added

- **YouTube Playlists** — connect with Google OAuth credentials, browse your playlists, and queue tracks for download
- **YouTube Music** — sync playlists and liked songs by pasting DevTools headers (requires Python 3 + ytmusicapi)
- **Apple Music** — browse library playlists via pasted amp-api headers; tracks resolve to YouTube for download
- **Connect helper images** — visual DevTools guides for YouTube Music and Apple Music header setup
- Shared **SelectDropdown** component for consistent media UI pickers

### Fixed

- Windows auto-update artifacts aligned with release verification in CI

## [0.1.10] - 2026-06-29

### Added

- **Maps (BETA)** — browse official COROS v5 map regions, download/cache packages locally, and install to the watch over USB with live copy progress
- **Route builder** — generate loop or point-to-point GPX routes via OpenRouteService with interactive map preview, route stats, GPX export, and **Share to phone** (QR + local HTTP hand-off)
- **Batch map transfer** — select multiple cached maps and install them in one job with a single continuous progress bar
- **Cancel map transfer** — stop an in-progress watch map install; files already copied remain on the watch
- **Activity pace baselines** from stored Training Hub activities for route time estimates
- Local persistence of Training Hub activities in SQLite for offline analytics
- Weekly activity aggregation and expanded daily metrics parsing for Training Hub charts

### Changed

- README and overview copy now describe CorosLink as a COROS watch companion (not Pace Pro–only) with Maps and Route builder screenshots
- Training Hub fitness trend, heatmap, and scores panel polish

## [0.1.9] - 2026-06-28

### Changed

- Personal Records panel always shows elevation gain, half marathon, and marathon slots (with "Not recorded" when empty)
- Removed Best Pace, 1 Mile, and 2 Mile from Personal Records

### Fixed

- 5K personal record time now matches COROS Training Hub by preferring API type 5 and the validated `duration` field instead of partial type 10 segments

## [0.1.8] - 2026-06-28

### Added

- In-app auto-updates via `electron-updater` (GitHub Releases)
- `scripts/verify-release-artifacts.mjs` to fail CI when update metadata is missing
- Training Hub **activity detail** split layout with inline route map, elevation chart, and GPS track fallback from GPX
- Training **heatmap** panel for activity frequency
- Richer parsing for personal records, race predictor, and upcoming workouts

### Changed

- Training Hub activity list and detail panels share a split view for faster browsing
- yt-dlp sync reuses already-downloaded files instead of re-downloading

### Fixed

- macOS CI now builds **DMG + ZIP** so `latest-mac.yml` is generated for auto-update

## [0.1.7] - 2026-06-27

### Added

- Linux x64 **AppImage** builds in CI and GitHub Releases
- Website download button for Linux

## [0.1.6] - 2026-06-27

### Added

- Split **Local library** and **Watch library** panels with a sync layout showing pending transfers at a glance
- Bulk select, transfer, and delete for local downloads and watch tracks
- Training Hub **zone distribution charts** for heart-rate and pace zones (training load, distance, and time)
- **VO₂ max widget** with banded gauge and recent trend readings
- Watch **connection smoke options** for development and testing without a physical watch (Pace Pro, Pace 4, Pace 3, Nomad, and other fixtures)
- GitHub Sponsors metadata and Buy Me a Coffee buttons on the README and website

### Changed

- Refreshed Training Hub layout and styling across fitness scores, trends, recovery ring, and summary tiles
- Updated Nomad hero artwork and training hub screenshot

## [0.1.5] - 2026-06-27

### Added

- Training Hub dashboard panels (fitness scores, race predictor, personal records, upcoming workouts)
- Expanded watch model support (Pace 4, Pace 3, Nomad) with model-specific presentation
- Download progress tracking for YouTube and Spotify sync jobs

### Changed

- Media library overhaul with unified local and watch track management
- Website updates and Vercel/Next.js build fixes

## [0.1.4] - 2026-06-27

### Fixed

- Training Hub activity file downloads

### Changed

- Unified media library with watch track listing
- Disabled YouTube hover previews in the embedded browser
- Migrated project website to Vercel/Next.js

## [0.1.3] - 2026-06-26

### Changed

- Aligned release version in `package.json` with git tags

## [0.1.1] - 2026-06-26

### Added

- GitHub Actions release workflow and installer build documentation

[0.1.28]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.27...v0.1.28
[0.1.27]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.26...v0.1.27
[0.1.23]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.22...v0.1.23
[0.1.22]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.21...v0.1.22
[0.1.21]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.20...v0.1.21
[0.1.20]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.19...v0.1.20
[0.1.19]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.18...v0.1.19
[0.1.18]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.17...v0.1.18
[0.1.17]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.16...v0.1.17
[0.1.16]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.15...v0.1.16
[0.1.15]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.14...v0.1.15
[0.1.14]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.13...v0.1.14
[0.1.13]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.12...v0.1.13
[0.1.12]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.11...v0.1.12
[0.1.11]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.10...v0.1.11
[0.1.10]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.9...v0.1.10
[0.1.9]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.8...v0.1.9
[0.1.8]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.7...v0.1.8
[0.1.7]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.6...v0.1.7
[0.1.6]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/JunAkerBuilds/CorosLink/compare/v0.1.1...v0.1.3
[0.1.1]: https://github.com/JunAkerBuilds/CorosLink/releases/tag/v0.1.1
