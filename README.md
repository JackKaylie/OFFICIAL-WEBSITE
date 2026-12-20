# FERALIS
The official Feralis website for clothing, mousepads, and creative projects.

## Firebase setup

The typing test works immediately with browser-local storage. To enable Google sign-in and cross-device sync, configure the Firebase web app in `pages/firebase-config.js`, enable Google under Authentication, create a Firestore database, and add your hosted domain (and `localhost` when developing) to the authorized domains.

Serve this folder through a local web server or its HTTPS hosted URL. Firebase authentication and uploads will not work reliably from a `file://` URL.

## Feralis Coach

The private Workroom opens on Feralis Coach, powered by a model running locally in Ollama. It can guide business tasks, draft product copy, and review an idea from customer, money, and operations perspectives. Messages stay on this computer and are not sent to a cloud AI service. The Coach cannot access the store, publish posts, or change records. Chat history stays in the current browser tab.

**One-time local setup:** Install Ollama, then run `ollama pull gemma3:4b` in PowerShell. Keep the Ollama app running and open the Workroom through `localhost` on the same computer. The Coach lists models installed in Ollama; chat is not persisted. Product drafts and Projects continue to use the existing private Firestore collections.

## Drawing reference library

Drawing References has its own page at [pages/drawing-references.html](pages/drawing-references.html), linked from Games.

Images are stored in Firebase Storage; source, license, and completion status are stored in Firestore. The public can browse the reference library and completed drawings, while only the configured admin can upload or remove images and update completion status.

1. In Firebase Console, enable Google sign-in, create Firestore, and enable Firebase Storage for this project.
2. Open the site through its hosted URL or a local web server, then go to Games > Drawing References and sign in with Google.
3. Copy your UID from the admin setup message or Firebase Authentication > Users. Set `window.CORE_DRAWING_ADMIN_UID` in `pages/firebase-config.js` to that UID.
4. Make sure the admin UID in both `firestore.rules` and `storage.rules` matches the config value.
5. Publish the contents of `firestore.rules` in Firebase Console > Firestore Database > Rules, and `storage.rules` in Firebase Console > Storage > Rules.
6. Reload the page. The admin upload form will be available for JPEG, PNG, or WebP images up to 10 MB each. Add a license/permission and source URL where applicable. Use the Library and Completed Drawings tabs to track finished drawings.

The rule files preserve per-user access for typing-test settings and runs, allow public reads of the reference library, and restrict reference writes/deletes to the one admin UID. Do not replace the admin checks with unrestricted authenticated or public writes.

## Habit tracker

Open Games > Habit Tracker or [pages/habit-tracker.html](pages/habit-tracker.html). Add named daily checklist compartments such as Morning Routine or Phone Apps, each with its own inner checklist, notes, item completion count, and streak. Use Add Checklist to create a compartment, and its inline Add item field to add child items. Edit a compartment to rename it, update notes, or change its items (one per line). Compartments can be collapsed or expanded, and that preference is saved.

Checking every child item completes its compartment; checking the parent checkbox completes every child item. Adding a new item makes the compartment incomplete again. The All, Due, and Done tabs filter today's compartments.

Checkmarks reset at midnight in the device's local timezone, including while the page is open and when returning after a missed day. Task titles, notes, and steps remain. Streaks count consecutive completed calendar days; a missed day breaks the streak.

The checklist editor's Streak (days) field lets you correct the displayed streak total. Today's completion is included in that total, and future daily completions continue increasing it normally. A checklist completed today has a minimum streak of 1; an incomplete checklist can be reset to 0.

Dailies are saved in this browser's local storage, not synced with Google or other devices. Clearing site data removes them. If storage is blocked or full, the page displays a warning and changes only survive in the current tab.

## Prompt manager

Open Games > Prompt Manager or [pages/prompt-manager.html](pages/prompt-manager.html). Organize prompts in nested folders, such as Pinterest Pins > Pin Types > Product Pins, with no fixed nesting limit. Use the breadcrumb to navigate, and edit a prompt to move it to another folder. Move a folder and all its contents using its Move button, or drag it onto another folder or a breadcrumb. Expand or collapse each prompt without losing access to its copy button. Deleting a folder moves its prompts and subfolders up one level. Search and Favorites include the current folder and its descendants. Existing prompts remain in the library root with their categories intact.

Sign in with Google to save prompts and folders privately to your account and sync across devices. To bring over prompts saved by the old browser-only version, open the published site in the same browser and click **Import browser prompts** after signing in. The import does not overwrite existing account records or remove the browser backup. Wait for the saved status before leaving; if a save fails, use Retry saving. The site does not send prompts to an AI service. Google sign-in and clipboard access require HTTPS or localhost.

**Required setup:** publish [firestore.rules](firestore.rules) in Firebase Console > Firestore Database > Rules. Prompt records use `users/{uid}/prompts/{promptId}` and folders use `users/{uid}/promptFolders/{folderId}`; only the matching signed-in account can read or write them.

## Private task manager

Open Games > Task Manager or [pages/task-manager.html](pages/task-manager.html). Sign in with Google, create sections such as Clothing brand or Ideas, and add tasks with notes, priorities, due dates, and subtasks. Tasks stay until you complete or delete them; they do not reset at midnight. Search, status filters, and sorting work within the selected section or across All tasks.

**Required setup:** publish the updated [firestore.rules](firestore.rules) in Firebase Console > Firestore Database > Rules. The task manager uses `users/{uid}/taskSections/{sectionId}` and `users/{uid}/tasks/{taskId}`. Only the authenticated account matching that UID can read or write those records. Other visitors and signed-in accounts cannot read your tasks. Existing typing, drawing, music, and feedback permissions remain unchanged. Google sign-in and authorized domains use the existing Firebase setup above.

There is no fixed total task or section limit in the app. Each task is a separate Firestore document; bulk additions commit in batches of 400, and the interface renders 80 matching tasks at a time with Load more. Firestore quotas, billing, and browser memory still apply: live listeners currently read all your task and section documents for counts, search, and sorting. A task supports up to 200 subtasks; split larger checklists into multiple tasks.

Bulk add accepts one task per line, numbered/bulleted lists, or JSON. Copy AI prompt copies a planning prompt for an external AI tool; the site does not call an AI service or automatically send your task list anywhere. Paste the generated result back into Bulk add, or import a `.txt` or `.json` file. Structured JSON can include details:

```json
[
	{
		"title": "Plan the first clothing drop",
		"notes": "Start with a small collection.",
		"priority": "high",
		"due": "",
		"steps": ["Gather references", "Compare fabric suppliers"]
	}
]
```

Bulk add validates the entire list before writing. If a later batch fails, already committed tasks remain saved and the editor retains only the remaining tasks for retry. Export backup downloads JSON containing your sections and all tasks; keep that file private. Importing its task list adds those tasks into the section selected in Bulk add, rather than automatically recreating the old section structure. Deleting a section preserves its tasks under All tasks as Unfiled; edit them to move them into another section.

The task manager requires sign-in and an initial online connection. It does not save task data to localStorage or enable persistent Firestore disk caching. Signing out or switching accounts clears the visible workspace and editors. Wait for the saved status before closing the page; failed saves keep the editor open, while writes awaiting a connection remain pending. Firebase Authentication uses the site's existing sign-in persistence, so sign out when finished on a shared device. Serve over HTTPS or localhost for Google sign-in and clipboard access.

## Music library

Music files are stored in Firebase Storage under `music/`; track titles, release status, and file URLs are stored in the `musicTracks` Firestore collection. The music page is public-read, while uploads, edits, and deletes require the configured site admin Google account.

1. In Firebase Console, make sure Cloud Firestore and Firebase Storage are enabled for the project. Choose a Storage bucket location near your audience. Google may require the project to be on the Blaze billing plan to create or use a Storage bucket; check the Firebase Console for the current project requirements and pricing.
2. Enable Google sign-in in Firebase Authentication, and add your hosted website domain (and `localhost` for local development) to the authorized domains.
3. Publish `firestore.rules` in Firebase Console > Firestore Database > Rules and `storage.rules` in Firebase Console > Storage > Rules. These rules make music readable by visitors but keep writes limited to the existing admin UID.
4. Open `pages/music.html` through the hosted site or a local web server, sign in using the Google account whose UID matches `CORE_DRAWING_ADMIN_UID`, and use the admin panel to upload tracks. New tracks can be added from the upload form without editing the page or redeploying.

The music page accepts MP3, WAV, M4A, and OGG audio up to 100 MB, and JPEG, PNG, or WebP artwork up to 10 MB. MP3 is recommended for faster playback and lower bandwidth. Tracks marked “Unreleased” are still public and playable; do not upload anything that must remain private.
