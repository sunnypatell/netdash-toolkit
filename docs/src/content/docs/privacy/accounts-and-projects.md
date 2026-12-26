---
title: Accounts and saved projects
description: What an optional NetDash Toolkit account stores, where it is kept, who can read it, and how to export or delete it.
---

You never need an account. All 63 tools work signed out, and 45 of the 63 can save a result to a project, which stays in your browser. Signing in does one thing: it keeps those projects in sync between devices and lets you share them.

## Signed out

Projects live in the browser's local storage, on this device only. Clearing the site's data deletes them, so export the ones you want to keep: **Projects**, then **Export all**.

No sign-in code loads until you open the sign-in box.

## Signing in

You can use an email address and password, or a Google account. [Firebase Authentication](https://firebase.google.com/support/privacy) by Google handles both. Your password goes straight to Google, and the project does not store it. A new one needs at least 8 characters, and a shorter one from before that rule still works.

By creating an account, with either of the two, you agree to the [terms](/legal/terms/) and confirm you are 13 or older.

| Kept by Firebase        | Why                                               |
| ----------------------- | ------------------------------------------------- |
| Email address           | to sign you in and to reset a password            |
| Name and picture        | shown in the menu; from Google, or a name you set |
| IP address of a sign-in | Google's own logs, kept for a few weeks           |

On the website, Google's sign-in script loads when you open the sign-in box. Its sign-in window, with a second script, loads when you choose **Continue with Google** or confirm that a Google account is yours. On phones and in Safari, that second script loads earlier, as you open the sign-in box. The links in account emails open a page that Google runs for this project, and lead back here. No other visit loads these scripts, even while you are signed in. Each visit while signed in does ask Firebase Authentication whether your session still holds.

The only emails are the ones that verify an address, reset a password or change an address.

If the app has projects from before you signed in, they are added to your account.

## What the account stores

The database is Cloud Firestore, in Google's `nam5` region in the United States.

| Record                 | Holds                                                                                           | Who can read it                       |
| ---------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------- |
| Project                | name, description, tags, notes, saved results, times, your email address, who it is shared with | you, and the people you share it with |
| Share                  | both email addresses, the project name, the permission, times                                   | you and the other person              |
| Entry for your address | your email address, your account id and the time it was written, once the address is verified   | anyone signed in who types it exactly |

An account made before version 4 can also have a profile record, which only you can read. Its address entry can hold the name and picture from that time, even if the address was never verified. The first time you open version 4 signed in with a verified address, the entry is written again without them.

[`firestore.rules`](https://github.com/sunnypatell/netdash-toolkit/blob/main/firestore.rules) enforces the last column on Google's side, and tests run against it on every change. Google, as the host, and the maintainer, as administrator, can technically reach the database.

:::caution[Not for secrets]
Projects are encrypted in transit and on Google's disks, but not end to end. Do not save passwords, private keys or tokens in one. A saved report leaves out cookies and what follows the host in a link with a key or token, but it cannot recognise every secret.
:::

A project can hold up to about 1 MB in an account. A saved report takes up to 40 KB for its text and 40 KB for its table. If a save would take a project over the limit, you are asked to choose another one. A project that is already larger stays in your browser, and the page says so.

## Sharing

You share a project by typing the email address of someone who has a verified account. They can either view it, or also edit its name, description, tags, notes and results.

Everyone on a shared project can get the email addresses of its owner and of the others on it. Only the owner can share a project further or delete it. The other person can leave at any time.

## Signing out

Signing out ends the session in this browser. It removes the note of your account id and email address, and the copies of projects shared with you.

If you have projects of your own, it asks whether they stay in the browser. Projects that stay still hold your account id, your email address and the email addresses of the people you share them with, so say no on a shared computer.

If Google ends your session, for example because you reset your password on another device, nothing is asked or removed. Sign in and out again to do that, or clear the site's data.

## Getting a copy, and deleting

- **Export:** the Projects page saves one project or all of them as a JSON file, which can be imported again.
- **Delete a project:** it leaves the browser, your account and everyone it was shared with. If you are offline, the account copy goes the next time you are online.
- **Delete the account:** the menu at the top right, **Account**, then **Delete account**. It removes your shares, projects and address entry first, then the sign-in itself. The note of your address in the browser goes too, and so do the projects there unless you choose to keep them. Google says that deleted data can stay in its backups for up to 180 days.

If you only sign in with Google, delete the account on the website: the desktop app cannot open Google's window to confirm it is you.

An account stays until you delete it. There is no automatic clean-up of old ones.

## Your own copy of the app

Accounts are off unless the build has Firebase settings, which `NEXT_PUBLIC_FIREBASE_*` variables provide. A fork without them has no sign-in and contacts no Firebase service. A fork with them keeps its accounts in its own Firebase project, not in this one.
