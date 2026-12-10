# Planner live copy in Google Drive

A Google Apps Script in your own Google account. Every minute it checks the planner for changes and, when
there are any, rewrites one Markdown file in your Drive: **Planner (live copy)**. It only reads the planner,
so it can't break it. Drive access is limited to files the script creates itself. No billing, no cost.

## Set up (about 5 minutes, on a computer, signed in to the Google account whose Drive should hold the copy)

1. Open https://script.google.com and click **New project**. Click "Untitled project" and name it **Planner live copy**.
2. Click **Project Settings** (gear, left). Tick **Show "appsscript.json" manifest file in editor**.
3. Click **Editor** (`< >`, left).
   - Open `appsscript.json`, select all, and paste the contents of [appsscript.json](appsscript.json).
   - Open `Code.gs`, select all, and paste the contents of [Code.gs](Code.gs).
   - Save (⌘S).
   - Next to **Services** (left), click **+**, pick **Drive API**, click **Add**. This switches on Drive for the
     script; without it Drive answers "Google Drive API has not been used in project … or it is disabled".
4. **Project Settings** → **Script properties** → **Add script property** twice:
   - `EMAIL`: your planner sign-in email
   - `PASSWORD`: your planner password (setup deletes it once the first copy is saved)

   Click **Save script properties**.
5. **Editor** → in the function menu at the top, pick **setup** → **Run**.
   - **Review permissions** → pick your account.
   - "Google hasn't verified this app": this is your own script. Click **Advanced** → **Go to Planner live copy (unsafe)**.
   - It asks for: only the specific Drive files you use with this app; connecting to an external service (the
     planner's database); running when you're not present (the every-minute timer). Click **Allow**.
6. The **Execution log** ends with `Done. "Planner (live copy)" is in the Drive of …`. That's it.
7. Optional: in Drive, make a folder (say **Planner**) and drag the files into it: "Planner (live copy)",
   "Planner (live copy) data" and the script, "Planner live copy". The script keeps updating them there; a file
   you delete is made again in My Drive (the script can't see your folders), so move it back once.

### If setup says "The planner key refuses requests from Apps Script"

The planner's web key is limited to the planner's website. Make a second key for the script:
https://console.cloud.google.com → project **planner** (`planner-a66cf`) → **APIs & Services → Credentials** →
**Create credentials → API key**. Edit it: name it "Apps Script", under **API restrictions** pick **Restrict key**,
tick **Identity Toolkit API** and **Token Service API**, **Save**. Copy the key into Script properties as `API_KEY`
and run **setup** again.

## Stop or remove

Run **stop** (stops the timer), or delete the Apps Script project. The two files it made stay in Drive until you
delete them: "Planner (live copy)" and "Planner (live copy) data".

## Notes

- Time zone for the "updated at" line and "(today)": `timeZone` in appsscript.json (America/Toronto).
- If you change your planner password, the script stops with a message in its executions list: put `EMAIL` and
  `PASSWORD` back and run **setup** again.
