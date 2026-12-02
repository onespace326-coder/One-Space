# OneSpace V38 — Executive Task Control & Mail Follow-up

## Included changes

### 1. Overview cleanup
- Removed the “Mail, organised for you” overview panel.
- Existing Unified Mail remains available as the dedicated inbox.

### 2. Task control in Executive Command
- Added an Executive Command task panel showing both Aries-created tasks and tasks created manually.
- Each task identifies its source as `AUTO · CREATED BY ARIES` or `CREATED BY ME`.
- Open tasks have a **Completed** action; every task has an **Ignore** action.
- Completed tasks stay visible in the Executive Command history until explicitly ignored.
- Ignored tasks leave the default task views and are available in the **Ignored** filter on My tasks.
- Task ignore state is saved in the existing `tasks.description` field as `Ignored: true`; no new database column or migration is needed.

### 3. Create tasks from upcoming deadlines
- The Upcoming tasks & deadlines calendar now offers **Create task for date**.
- The selected calendar date is carried into the new task deadline field.
- Date-picker values are converted to end-of-day timestamps before saving, so deadlines survive a reload and continue driving Aries reminders.
- The existing manual task entry flow and Aries task capture remain available.

### 4. Received mail follow-up in Executive Command
- Added a Received Mail · Follow-up list showing recent person-to-person inbox messages.
- Each message displays the sender, subject, preview and received time.
- **Reply** opens the existing reply composer for that message. OneSpace does not send a reply automatically; the user still reviews and explicitly sends it through the existing approval/send flow.
- **Ignore** stops Executive Command and Aries follow-up reminders for that message. The original email is not deleted, archived or marked read.
- Messages with a matching sent reply in the same thread are removed from the pending follow-up list.
- Ignored-mail IDs are stored in browser local storage, scoped by OneSpace login. This state is not synchronized across devices in this release.

### 5. Aries reminders
- Near-deadline and overdue task reminders ask whether the task has been completed.
- The Aries reminder card offers **Completed** and **Ignore** actions.
- Unanswered person-to-person email gets a follow-up reminder after 24 hours and then at most once per day until a reply is detected or the user chooses Ignore.
- The reminder card offers **Reply** and **Ignore** for mail follow-ups.
- These client-side reminders run while OneSpace is open in the browser. They are not a server-side push or background scheduler.

### 6. Single-mailbox and existing workspace behavior
- Retains the V37 single-selected-Google-mailbox data boundary, account-scoped Gmail loading, calendar/Drive filtering, verified source-email task links, and existing notification behavior.
- Updated asset query versions and service-worker cache generation to V38.

## Database impact

No SQL migration is required. Task ignore state uses an existing text description field. Mail ignore state is local to the browser and current OneSpace login.

## Deployment

1. Back up the current OneSpace repository.
2. Extract the ZIP contents into the existing website repository root, preserving the `assets/`, `icons/`, and `supabase/` directories.
3. Deploy the static site.
4. Hard-refresh the browser. The service-worker generation is now `onespace-v38-task-mail-followup-1`.
5. Open Executive Command and verify the task panel, incoming mail follow-up actions and task filters.
6. In Upcoming tasks & deadlines, select a date and use **Create task for date**.
7. Test an Aries due-date reminder and use **Completed** or **Ignore** from the reminder card.
8. For mail, choose **Reply** to open the existing composer, or **Ignore** to suppress follow-up reminders without changing the Gmail message.

## Verification and limits

- `onespace-v38-regression.test.mjs`: 36 static regression checks passed.
- Changed external JavaScript files passed Node syntax checks.
- Task checkbox completion is saved to the signed-in account; the task row no longer exposes a destructive delete shortcut, keeping Ignore as the explicit removal-from-active-view action.
- All 16 inline JavaScript blocks in `index.html` parsed.
- Local HTML asset references resolved.
- No live Supabase/Gmail API operation, browser visual test, OAuth test, server-side deployment, or cross-device mail-ignore test was performed.
- Gmail reply delivery still depends on the already configured `aries-approve-reply` and Google send Edge Functions, Gmail send permissions, and the existing user approval flow.
- Aries reminders are page/browser based; they do not run when the site is fully closed.
