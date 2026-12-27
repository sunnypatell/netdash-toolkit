---
title: Using the tools
description: Search by pasting what you have, share a result as a link, save it to a project, export it, and work offline.
---

## Paste what you have

The search box on the home page finds tools by name, and it also recognises what you paste. It answers what it can on the spot and offers the tools that take it from there.

| You paste                               | For example                           |
| --------------------------------------- | ------------------------------------- |
| An address, prefix, range or AS number  | `192.0.2.10/26`, `AS15169`            |
| A domain or a link                      | `example.com`                         |
| A MAC address                           | `3c:22:fb:12:34:56`                   |
| A CVE id or a hash                      | `CVE-2021-44228`                      |
| A number, a time or a cron expression   | `1767225600`, `*/15 * * * *`          |
| A command                               | `dig mx example.com`                  |
| A question                              | `how many hosts in a /26`             |
| A token, certificate, headers or a dump | a JWT, a PEM file, a hex dump         |
| A list                                  | addresses or domains, one on each row |

Recognising happens in your browser. Nothing is looked up until you choose a tool.

## Keyboard

| Key                         | What it does                                 |
| --------------------------- | -------------------------------------------- |
| `Ctrl` + `K` or `Cmd` + `K` | Open the search on any page                  |
| `/`                         | The same, when you are not typing in a field |
| `Up`, `Down`, `Enter`       | Choose and open a result                     |
| `Ctrl` + `Enter`            | Open it in a new tab                         |
| `Esc`                       | Close the search                             |

To switch `/` off, search for "slash" and choose **Turn off the / shortcut**.

## Come back to a result

- **Copy link** gives you an address that opens the tool with what you entered. The person who opens it runs the check again, so they see the answer of that moment. Tools for passwords, tokens, keys and pasted text leave that text out of the link, and the message after copying says so.
- **Pin** keeps a tool on the home page, above the full list. The last six tools you used are there too, with what you last typed in them.
- **Reset** clears the tool.

## Save to a project

45 of the 63 tools can save a result to a [project](/projects/), together with your notes.

- **Some load it back**, so you can go on from there: Subnet Calculator, VLSM Planner, ACL Generator, DNS Tools and others.
- **The rest save a dated report:** the answer, the facts behind it and its table, as they were at that moment. You read it on the Projects page. Its button opens the tool, and nothing runs again until you press the button there.

A long report keeps the start of its text and table, and says how much that is. The search on the Projects page and on the home page finds what you saved by its name and notes, and the Projects page looks inside the results too.

Projects stay in your browser unless you sign in, and signing in is optional. [Accounts and projects](/docs/privacy/accounts-and-projects/) explains syncing and sharing.

## Export

Tools with a longer result have an **Export** button. Depending on the tool, it saves CSV, JSON, plain text or a format for another program, such as a calendar file with certificate expiry dates.

In a CSV file, text that starts with `=`, `+`, `-` or `@` gets a `'` in front, so a spreadsheet does not run it as a formula. Numbers, generated passwords and file hashes are written exactly as shown.

## Work offline

Every page you open on the website is kept in your browser, up to 100 pages, so it opens without a connection. What you typed and your results are not kept with it. Tools that ask an outside service still need a connection. The desktop app has every page from the start.
