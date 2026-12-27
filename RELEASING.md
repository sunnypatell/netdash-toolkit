# Releasing NetDash Toolkit

a release is a `v*` tag. [release.yml](.github/workflows/release.yml) turns it into installers for windows, macos and linux (x64 and arm64), checksums, provenance, an sbom, release notes and a homebrew update. nothing here needs a secret or a paid account. the `NEXT_PUBLIC_FIREBASE_*` repository variables hold the same public settings the website serves, and without them the desktop app has no sign-in.

## 1. prepare

on a branch, then merged to `main` like any other change:

1. `version` in `package.json`.
2. `CHANGELOG.md`: rename `[Unreleased]` to `[X.Y.Z] - YYYY-MM-DD` and start a new empty `[Unreleased]`. this section opens the release notes.
3. `data/changelog.json`: add the release as the first entry. the app shows that version, and a test fails if it disagrees with `package.json`.

leave `Casks/netdash.rb` alone. the release updates it.

## 2. try it first

two ways, neither of which touches the latest release or homebrew:

- **installers only.** in actions, run the release workflow on any branch. the files stay on the run for 7 days.
- **a public candidate.** `pnpm release --rc` tags the branch you are on as `vX.Y.Z-rc.1` (then `rc.2`, and so on) and publishes a prerelease. `package.json` keeps the plain `X.Y.Z`.

## 3. release

from an up to date `main` with a clean tree:

```bash
pnpm release --dry-run   # checks everything and prints what it would do
pnpm release
```

it refuses a version that is already tagged, files that disagree about the version, a commit whose required checks failed, and local changes. then it pushes the tag, waits for the build (about 20 minutes) and opens the homebrew pull request, which merges itself once its checks pass.

that pull request comes from you and not from the workflow, because github ignores checks started by a workflow's own token, so one opened by the workflow could never merge. if you push the tag by hand, the run's summary has the command to open it.

## 4. check it

install it on a machine you have, then check one download the way a careful user would:

```bash
gh release download vX.Y.Z -p checksums.txt -p "*-mac-arm64.dmg"
sha256sum -c checksums.txt --ignore-missing
gh attestation verify NetDash-Toolkit-X.Y.Z-mac-arm64.dmg --repo sunnypatell/netdash-toolkit
```

## when something fails

| where it stopped               | what to do                                                                                                                                |
| :----------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------- |
| before "Publish the release"   | nothing is public yet. fix it on `main`, delete the tag (`git tag -d vX.Y.Z && git push origin :refs/tags/vX.Y.Z`) and release again      |
| in "Publish the release"       | re-run the failed jobs. the release stays a draft until every file is attached                                                            |
| in "Prepare the Homebrew cask" | re-run that job, then open the pull request with the command in the run's summary                                                         |
| after publishing               | ship a patch release. never replace a file: its checksum, provenance and cask all describe the exact bytes, and people have downloaded it |

only an admin can delete a release tag. a flaky runner needs none of this: re-run the failed jobs and the same tag carries on.

## what each check is for

| check                                               | why it exists                                                                             |
| :-------------------------------------------------- | :---------------------------------------------------------------------------------------- |
| `check-release.mjs`                                 | file names come from the version and notes come from the tag, so the two have to agree    |
| `codesign --verify`                                 | intel mac builds shipped with no signature at all before 3.0.1                            |
| `electron:smoke`                                    | starts the packed app and calls one native operation, on all three systems                |
| `stage-assets.mjs` and `scripts/release/assets.mjs` | download names are public. a renamed or missing file breaks links, the cask and the notes |

## signing

the installers are not signed by apple or microsoft, since both charge for it. macos builds carry an ad-hoc signature, which is enough to run on apple silicon but not to pass gatekeeper. [release-notes.md](.github/release-notes.md) tells people exactly what they will see and how to get past it. keep it honest when that changes.

## firestore rules and indexes

`firestore.rules` and `firestore.indexes.json` are deployed by hand, because a deploy job would need a standing google cloud key in this repo. run the tests first (java 25 or later):

```bash
pnpm test:rules
npx firebase-tools@latest deploy --only firestore
```

the index file only turns indexes off, for the project fields no query uses. everything else relies on the automatic ones.

## staying inside the free hosting plan

vercel counts every request, and the allowance is shared by every project on the account.

- run browser tests against the local export (`pnpm build`, then serve `out/`), with only a few requests to the live site after a release. one day of testing against the live site cost more than months of visitors.
- the project's firewall on vercel refuses addresses this site never has, such as dotfiles, `.php`, `.env`, `.log`, `.ini` and archives, and it challenges an address that sends over 3,000 requests in ten minutes. refused requests are not counted. a published file with a name like that would be refused too.

## what looks after itself

- dependabot opens at most a few grouped pull requests a month. minor and patch updates of test and lint tools merge themselves once the required checks pass. anything that ships to users waits for you, and majors never open on their own.
- pushing to a feature branch runs no workflow until it has a pull request, and vercel builds only `main` (`vercel deploy` makes a preview by hand). a draft skips the windows and macos runners, and a newer push cancels the older run.
- no workflow runs on a schedule, so nothing fails while nobody is looking.
