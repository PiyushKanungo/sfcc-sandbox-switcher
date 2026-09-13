# Changelog

## 0.9.0

**Storefronts are two facts now, kept apart, and much easier to explain.**

A **site** belongs to the project. `RefArch` is `RefArch` wherever the project is deployed, so
the site list is declared once for the whole sandbox list and works on every entry, resolved
against that entry's own hostname. There is no per-sandbox site list any more and nothing to
reason about: adding a site adds it everywhere.

An **alias** belongs to one sandbox. An address does not travel —
`https://dev-shop.example.com` is one box — so where an instance is reached through its own
domain, that is an alias set on that sandbox, and always **against a site the project already
has**. Set it from *Storefront alias…* on the row's `⋯` menu, as an optional step when adding a
sandbox, or through the pencil later; blank the address to put that site back on the standard
one. A sandbox with no aliases resolves every site the ordinary way.

What this replaces is the question *"site id or full URL?"*, which made one question out of two
and then had to decide — differently on three screens — whether the answer belonged to the
project or to one box. The kind question is gone entirely: you are asked for a site id, and
separately for an address if an instance needs one.

**Reading an older list still works.** A storefront written as a bare URL opens exactly as it
did. Per-sandbox `sites` arrays are no longer read — if you had one, add those ids to the
top-level `sites` and give the sandbox an alias if it needed a different address.

## 0.8.0

Three reviews of the interaction design, the interface copy and the first-run experience.
Everything here came out of one of them.

**The first run is no longer the worst moment in the product.** Opening a project with a
`dw.json` and nothing saved used to show a question mark meaning "this may have been edited by
hand" — an accusation aimed at someone who had never used the tool — then a picker that did not
contain the sandbox they were looking at, then a six-step form asking them to retype a hostname
the status bar was displaying. The picker now opens with **Save `abcd-001` to your list**, which
takes two questions because the address and username come from `dw.json`. The question mark is
reserved for a host that is genuinely missing from a list that exists.

**An address you typed by hand can be kept.** Switching to an unsaved instance now offers to
save it, instead of leaving you to reopen the picker and type it again.

**The palette reaches everything.** *Open Storefront* and *Open Logs* were behind the `⋯` icon
only, which renders on a hovered row — so they were mouse-only and effectively invisible. Both
are commands now.

**The status bar announces itself to a screen reader.** Its two most important facts —
protected, and not-in-your-list — were carried entirely by icons, which read as nothing.

**Orange means one thing again.** A `dw.js` project used to colour the indicator permanently,
which is the loudest signal the product has, for a condition that is neither a risk nor about
the target. It now says what it is without shouting, so the colour belongs to protected
instances alone.

**Clear Stored Password stopped claiming success when it did nothing** — on a fresh install it
reported removing a password that was never there — and says so when `dw.json` has no address,
where it used to do nothing at all, silently.

**A broken sandbox list is reported once, briefly, with a way in.** It used to paste every
problem into one warning on every picker open, absolute paths and all, in a product whose
diagnostics report exists to strip exactly that. The report has the detail, and redacts.

**A duplicate storefront is refused while you can still fix it**, rather than after three
answered prompts.

**Smaller things:** the add-sandbox counter no longer promises six steps and asks seven; the
username step is skipped when `dw.json` already has one; empty lists offer to add a sandbox
rather than stating a fact; the picker stops printing each sandbox's hostname twice; a
malformed `dw.json` offers to open itself; `$(trash)` means "delete an entry" and
`$(circle-slash)` means "forget a password", consistently; and the wording for the keychain,
the protected flag and removal is now one sentence each rather than three.

## 0.7.0

**Storefronts are declared once for the whole list, not once per sandbox.** A project's sites
are a property of the project, not of the box it is deployed to — `RefArch` is `RefArch` on dev,
QA and staging. Declaring them per instance meant answering the same question once per sandbox
and getting it wrong on the one you forgot. They now live at the top of `sandboxes.json` and
every entry inherits them:

```json
{
  "sites": ["RefArch", { "site": "RefArchGlobal", "label": "EU storefront" }],
  "sandboxes": [ … ]
}
```

**Storefronts can be named.** `RefArchGlobal` says little and a URL says less, so adding one
ends with an optional label. That is what the picker shows, with the site id beside it. Leave it
blank and nothing changes.

**Adding one no longer asks you to confirm it.** There was a toast afterwards, in the corner,
easy to miss and pointless to answer — nobody enters a storefront they do not want. It saves
immediately.

**There is now an obvious way to add a second one.** *Storefronts…* sits at the bottom of the
sandbox picker, next to *Add a sandbox…*, and the "which storefront?" picker carries an *Add a
storefront…* row. Previously the only route was the pencil, which is not where anyone looked.

It is at the picker's level rather than on a sandbox's `⋯` menu because the list is not about
one sandbox — the same reason the password key sits in the title bar. Opening a storefront
stays on the row: that part genuinely is per-sandbox.

**An alias stays with the instance it belongs to.** A site id and a domain are different kinds
of fact: `RefArch` is `RefArch` everywhere, but `shop.example.com` is one box. So entering a
**site id** saves it for the whole list, and entering a **full URL** saves it for that sandbox
alone — otherwise the row for `qa` would have opened production. The prompt says which is
happening as you pick.

A sandbox's own storefronts are shown *in addition to* the shared ones, so adding dev's alias
does not hide the project's sites on dev, and its rows are marked *this sandbox*. Naming a
shared site in a sandbox's own list refines it rather than duplicating it. The pencil's
*Storefronts* field edits that entry directly, with *Remove all of this sandbox's own
storefronts* to clear it.

Existing per-sandbox `sites` keep working; they are now additive rather than replacing the
shared list, which only matters if you had both.

## 0.6.1

**A mis-pasted password could end up in `dw.json` as the hostname.** The picker accepts free
text so you can switch to an address you have not saved, and the only check on that text was
that it contained a dot. A password with a dot in it passed, was offered as a sandbox, and one
Enter later was written to the file we tell you to keep out of version control. It now has to
look like a hostname.

**`dw.json` is genuinely left alone now when a key has to be added.** Adding `code-version` to
a file whose last key was `"cartridge": ["app_storefront", "int_vendor"]` reflowed that array
across three lines. That is the common Prophet layout, and switching to a sandbox that declares
a code version is the ordinary operation — so the promise this extension leads with was
breaking on a routine switch. The same fix went into `sandboxes.json`, where adding one sandbox
had been rewriting entries your teammates wrote.

**A `dw.json` with the same key twice is refused instead of guessed at.** Readers disagree
about what it means: the last value wins when the file is read, the first when it is edited. So
the indicator could show one instance while uploads went to another — a silent wrong-sandbox
deploy, which is the failure this extension exists to prevent.

**Forgetting one sandbox's password no longer prompts about a different one.** Clearing a
credential offers to replace the active instance's password, but it was offering that whenever
the active instance had none stored — including when the password you just cleared belonged to
somewhere else entirely. It now offers only when the credential removed was that instance's.

**The explanation on that prompt is actually visible.** It lived in a field VS Code renders
only on modal dialogs, so the notification showed two buttons and no reason to prefer either.

**Diagnostics no longer prints the path it promised to redact.** The report redacted every
path it formatted itself, but passed through the ones embedded in parser and sandbox-list
errors — which lead with the absolute path of the file, and a project folder is routinely a
client's name. The report says it is safe to paste publicly; now it is.

**A command that fails says what failed.** Errors escaping a command handler surfaced as VS
Code's own "Running the contributed command … failed", which names no cause. On a machine where
`dw.json` cannot be written, a password update would store the new secret and then fail to
update the file, leaving the two disagreeing behind a message that explained none of it.

## 0.6.0

**The sandbox you are on sits at the top of the picker.** Every row carries actions that apply
to that row — Business Manager, the logs, a storefront — and the instance you want those for is
almost always the one you are already pointed at. Buried three deep in a long list, reaching it
meant scrolling past everything else first. The rest of the list keeps the order you wrote it
in.

**Updating a password asks what changed, not where to start.** It used to open with "which
sandbox?" and only afterwards ask how far to apply the answer — which put the mechanical
question first and, for a team that uses one Business Manager account everywhere, asked
something with no meaningful answer: you picked an instance arbitrarily and then widened it
back out.

It now opens with what changed — the password for an account, or one sandbox on its own. The
common case is two questions instead of four, and picking a single instance is still there for
sandboxes whose passwords have diverged.

The option that applied one password across *different* usernames is gone. It was right for
nobody except by coincidence, and it made overwriting a working credential with one that cannot
authenticate a single keystroke away.

Nothing is written until the password itself is entered, as before.

**Open the storefront and the logs, not just Business Manager.** Both are on the `⋯` menu of
each sandbox row, and both act on that row rather than on whichever instance you are pointed
at.

The logs need no setup — every instance serves its WebDAV log directory from the same path.
This opens the listing, for when you want to see what files exist or take one whole; Prophet
tails them in the editor and does that better.

Storefronts need something the hostname cannot supply. An instance hosts as many sites as the
project defines, and their ids are not discoverable without an authenticated API call this
extension does not make. So the first time you ask it asks you, then offers to remember the
answer on the sandbox entry. List several and it asks which one.

It asks which kind you are entering — a site id or a full URL — rather than accepting either in
one box and working it out. Hostnames can be inferred like that because `abcd-001` and the full
address are two spellings of one idea; a site id and a domain are not, and guessing on the
user's behalf only hides the question. Asking also makes each prompt specific about what it
will accept.

Storefronts can be added and removed through the pencil on a row, under **Storefronts** —
previously there was no way to change them short of editing the JSON. The list you get when an
instance hosts several also ends with **Add a storefront…**, so a new one can be added from the
list you are already looking at rather than from a different menu.

## 0.5.0

**New: forget all stored passwords.** The key in the picker's title bar now offers two ways
through a rotation instead of one.

Updating applies a password you type to several sandboxes at once. It is less work, and it can
be wrong: it stores whatever you typed without any way to check it, so a typo becomes several
instances that quietly fail to upload with nothing pointing at the cause.

Forgetting removes the stored passwords instead, so the next switch to each sandbox asks
again. More typing, spread across the days you actually visit each one — but it cannot store a
wrong value, it needs no knowledge of the new password, and it is the only option that copes
with instances whose passwords have diverged.

`dw.json` keeps the password it already holds, and Prophet reads it from there, so uploads use
the old one until it is replaced — which is true from the moment the password is rotated,
before anything here is run.

**Clearing a password now offers to replace it, whichever way you cleared it.** The prompt that
normally collects a password happens on a *switch*, and you cannot switch to the instance you
are already on — so clearing the active sandbox's credential used to leave you having to
switch away and back to recover. That applied to Clear Stored Password and the row's Forget
too, not just to forgetting them all. All three now offer the replacement directly.

It is deliberately not offered merely because nothing is stored: a fresh install on a project
whose `dw.json` already works has nothing stored either, and asking there would be demanding a
password nobody needs.

**Removing a sandbox now confirms whichever way you do it.** The command palette route
removed an entry with no confirmation at all while the row's route asked first — two answers
to the same question, and the one without a safeguard was the one a newcomer finds first. Both
now go through the same code, confirm the same way, and offer to forget the stored password.

**Settings are documented**, and the page no longer links to a repository you cannot open.
Problems are best reported through the Q & A tab, ideally with the output of Show Diagnostics.

The confirmation names the accounts affected and counts only passwords that actually exist,
rather than the size of your sandbox list.

## 0.4.1

Adds the demo recording to the extension page, so what this does is visible before you install
it rather than described. No functional change.

## 0.4.0

**Everything is reachable from the picker.** Five of the eight commands existed only in the
command palette, which is a fine place for someone who knows to look and an invisible one for
a developer handed this extension by a colleague — including the password update they will
need the first time their Business Manager account expires.

Each sandbox row now carries a `⋯` next to the pencil, holding the actions that belong to that
one sandbox: open its Business Manager, forget its stored password, remove it from the list.
The picker's title bar carries a key for updating a password, which sits apart because it
usually covers several instances at once rather than one.

No rows were added to the list to do this. Show Diagnostics stays in the palette.

## 0.3.0

**New: `SFCC Sandbox: Update Password`.** Business Manager passwords usually expire on a
schedule, and most teams use one account across every sandbox — so rotating it meant switching
to each instance in turn and retyping the same password. Now it is one prompt, with the option
to apply it to every sandbox filed under that username. The instance you are currently on gets
`dw.json` updated too, so uploads keep working immediately.

**Adding a sandbox now tells you if it will not show up.** There was a report of an entry
being added and then not appearing in the list. It could not be reproduced, and the old
confirmation was a four-second status flash naming neither the file nor the outcome, so there
was nothing to go on. The entry is now read back through the same loader the picker uses: if
it is not visible, you get a warning naming the file it was written to, with buttons to open
that file or show diagnostics, instead of being told it worked.

**Clearer step numbering while adding.** The prompts read "Add sandbox (1/6)", which looks
like it is counting sandboxes rather than questions. They now say "step 1 of 6".

**A password is no longer stored before the switch it was typed for.** Entering a password and
then abandoning the switch used to leave a credential in your keychain for an instance you
never used. Nothing is stored until the switch has actually been written.

**Removing a sandbox offers to forget its stored password.** A credential outliving its entry
is a secret nothing will ever remind you about.

## 0.2.1

**The picker now highlights the sandbox you are already on.** It used to highlight the first
entry regardless, which meant opening the picker to check where you were and pressing Enter
switched you somewhere else — the exact failure this extension exists to prevent. Typing an
address still focuses that, since it is what you are aiming at.

**Diagnostics no longer prints directory names.** The report promised that paths were
redacted and only redacted the home directory, so a project folder — routinely named after a
client — appeared in full. Only the filename survives now.

## 0.2.0

**Edit a sandbox from the picker.** Every saved sandbox now carries a pencil button; clicking
it goes straight to that entry's fields instead of switching to it. Also available as
`SFCC Sandbox: Edit Sandbox` from the command palette.

Change one field at a time — address, code version, username, label, or whether it is
protected — without opening the JSON. Leaving a value blank clears the field, so a code
version can be removed once set.

**Keep your sandbox list wherever you like.** The save prompt now offers *Choose a location…*
alongside the project and personal options, and remembers where you put it in the
`sfccSandboxSwitcher.sandboxListPath` setting. The location has to be recorded because the
extension only reads lists from places it knows about — a file saved anywhere else would be
written once and never seen again.

## 0.1.2

**Code version is left alone unless you ask for it.** Which code version you deploy into is
your decision, not a consequence of which sandbox you are pointed at, so switching no longer
touches `dw.json`'s `code-version` unless a sandbox explicitly declares one. The Add Sandbox
prompt no longer pre-fills it either — blank is the sensible answer for most people.

**Clearer Add Sandbox prompts.** The first step asked for "a sandbox id or a hostname" while
the *next* step also asked for an "id", meaning something completely different. It now asks
plainly for the address, says a short name comes next, and numbers the steps.

**Prompts close when you click away.** Every prompt was pinned open; now only the password
prompt is, since that is the one where you may need to go and open a password manager.

**Status bar position applies immediately.** Changing the alignment or priority setting used
to do nothing until the window was reloaded.

**New: `SFCC Sandbox: Show Diagnostics`.** Produces a report you can paste into a bug report
without sanitising it — hostnames, usernames and paths are redacted by construction, and
passwords are never included. It reports whether a credential exists, not what it is.

## 0.1.1

Fixes the extension failing to start. 0.1.0 was packaged against a dependency's UMD build
whose internal `require()` calls could not be bundled, so loading it threw and the extension
hung on "Activating…" forever. Nothing in 0.1.0 worked; upgrade to this version.

Bundling now uses the ESM entry point, and a smoke test loads the built bundle and activates
it — the source-level tests all passed while the shipped artifact was broken, so the test
suite now covers the file that actually ships.

## 0.1.0

First release.

- Status bar shows the sandbox `dw.json` currently points at, with its code version.
  Protected instances get a warning colour; a hostname that is not in your list is marked.
- Click to switch. The picker takes a saved sandbox, a bare id like `abcd-001`, or a pasted
  Business Manager URL.
- Passwords are stored in the operating system keychain through VS Code's `SecretStorage`,
  keyed per `username@hostname`, and asked for once per instance.
- Sandbox lists merge a committed project file over a personal one, so a team can share a
  list without anyone's personal instances going into it.
- Instances can be marked `protected` to require confirmation before switching.
- Switching preserves everything else in `dw.json` byte-for-byte: key order, indentation,
  line endings, and keys this extension does not own such as `cartridge`, `client-id`, `p12`
  and `sitecode`.
- Warns when `dw.json` sits in a git repository without a `.gitignore` rule covering it, and
  offers to add one.
- Takes no privileged action: no child process, no native module, no network call.
