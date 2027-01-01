# Changelog

## 1.0.1

The extension works exactly as before.

- The introduction now says that the password or key in use is also written to `dw.json`.
- More search tags, so the extension is easier to find.

## 1.0.0

The first stable release. It works exactly like 0.8.6, which was tested with the real Prophet before
this version was published.

- **A new icon**, and a matching color on the Marketplace page.
- **Clearer pages.** They now say who the extension is for, and how it works alongside Prophet and
  Salesforce's own B2C tools.
- **A new demo** that also shows Prophet uploads stopping and starting again.

## 0.8.6

**Uploads no longer begin on the sandbox you just left.** Pressing **Start uploading** soon after a
switch could start Prophet on the previous sandbox. That was usually noticed and corrected, but on a
very busy computer it could be missed, while the status bar named the new one. Now Prophet gets about
12 seconds to read the change first, and uploads are stopped unless Prophet confirms that it is on the
right sandbox.

**A new username, password or key stops uploads too.** Changing one in `dw.json` by hand used to leave
Prophet uploading with the old one.

**Uploads started with Prophet's own command are followed.** When you save a file, or have Prophet's
output open, you get the same messages as with **Start uploading**: when saves count, which files were
saved too early, and why Prophet could not connect.

**Smaller changes.** A read-only `dw.json` is explained in plain words. Using a username temporarily no
longer leads to a question about its password on the next switch. A protected sandbox question that an
AI tool has stopped waiting for no longer holds up later switches, and says that it has a time limit.

## 0.8.5

**You are told when saves count, also when Prophet starts by itself.** Open a project with Prophet's
uploads turned on, and the status bar says to wait and then says when saves upload. A file saved too
early is named. Until now this only worked after pressing **Start uploading**.

**"Could not connect" is only said when it is true.** Prophet tries again after a failed connection and
often succeeds, but you were told at once that nothing was being uploaded. Now you are told when it
stops trying, and why: the sign-in was not accepted, the code version does not exist, or the sandbox
cannot be reached. An upload that was cut off partway is called incomplete.

**Each sandbox keeps its own username.** One saved without a username used to take the username of the
sandbox you were leaving. Now you are asked the first time you switch there, and the answer is
remembered on your computer. It is not added to a list your team shares. If you already have a
password or key saved for that sandbox, you are not asked.

**Smaller changes.** The warning about files saved too early names the cartridge. Diagnostics no longer
show the name of your code version.

## 0.8.4

**You can sponsor the project.** The extension page has a Sponsor link to GitHub Sponsors. The
extension is still free, and nothing about how it works has changed.

## 0.8.3

**You can see when saves start to count.** When Prophet's uploads start, it first uploads every
cartridge, and a file saved in that time does not reach the sandbox. After **Start uploading**, the
status bar now says to wait, and then says when saves upload. It used to say that Prophet was
uploading all along.

**Files saved too early are named.** If a cartridge file changed during that first upload, you are
told which one, so you can save it again. Files changed by an AI tool count too.

## 0.8.2

**Prophet no longer restarts on the old code version.** Pressing **Start uploading** soon after
changing a code version, password or key could start uploads with the old details, while the status
bar said all was well. The button now waits until Prophet has read `dw.json`, which takes about 12
seconds after such a change. If Prophet still reports a different code version, its uploads are
stopped and you are told. You are also told when Prophet cannot connect.

**You are warned when a password replaces a key.** Typing your saved password into `dw.json` for a
sandbox that uses a WebDAV key brought no message, and uploads then failed. Now you can put the key
back with one click.

**A password or key found only in `dw.json` is filed as what it is.** The first switch away asks
which of the two it is. It used to be saved as a password every time.

**More time to answer an AI tool's switch.** The question about a protected sandbox now waits almost
two minutes instead of 50 seconds.

## 0.8.1

**Editing the sandbox you are on updates `dw.json` straight away.** A new code version, address,
username or upload address used to wait until you switched away and back. Prophet uploads are stopped
first, as in a switch. Editing any other sandbox still leaves `dw.json` alone.

**Every sandbox keeps its own code version.** One saved without a version used to run on whatever the
previous sandbox left in `dw.json`. Now you are asked for it the first time you switch there. An AI
tool cannot answer that, so the first switch to such a sandbox is yours.

**Changes made in `dw.json` by hand can be saved.** Change a code version, username, password, upload
address or address in the file and you are asked: save it for this sandbox, or use it temporarily
until you switch. For a password you say whether it is your Business Manager password or a WebDAV
key, and it goes to your keychain. Type the address of a saved sandbox and you are offered a switch
to it with its saved details.

**Menus close when you click outside them.** Some stayed until you pressed Escape. Boxes you type or
paste into still stay open, so you can fetch a key from Business Manager.

## 0.8.0

Your AI tools can switch sandboxes for you, and every tool that reads `dw.json` ends a switch on the
same one.

**AI tools can check and switch your sandbox.** Say yes once, and Claude Code, Codex, GitHub Copilot
CLI, Gemini CLI and Antigravity learn a small `sandbox` command. When work needs another sandbox, the
AI asks you, and the switch goes through this extension instead of an edit to `dw.json`. A protected
sandbox always needs your click in VS Code. The command never shows a password. **Connect AI Tools**
in the command palette changes your choice, and disconnecting or uninstalling takes our lines out of
their files again. Tested with Claude Code so far.

**A switch no longer loses a password or key that was only in `dw.json`.** One pasted in by hand, or
there since before you installed this, was written over by the first switch away. It is now saved to
your keychain first. If a different one is already saved, you choose which to keep.

**Two logins for one sandbox stay apart.** A switch or a password update could write your details over
those of another user, such as a build server.

**Your username stays out of the team's list.** Saving a sandbox to **This project** used to include
the username from your `dw.json`, so teammates were asked to sign in as you.

**Moving your personal list takes everything with it.** Storefront sites and comments used to stay
behind.

**Prophet no longer keeps uploading to the previous sandbox.** Prophet takes its address and
password from `dw.json` when uploads start, and keeps them until uploads start again. After a
switch the status bar named the new sandbox while your saves still went to the old one. This page
used to say that switching took effect immediately. That was wrong. A switch now stops the uploads
first and gives you a button to start them on the new sandbox. It then checks that they really
did, because Prophet needs a moment to read the file, and longer in a large project. Nothing
starts by itself, since starting replaces every cartridge there. The same now happens when
`dw.json` is changed by hand or by git, and when you update a password.

**The status bar keeps up with your sandbox list.** If your personal list is kept outside the
project, adding a sandbox to it by hand left the status bar marking that sandbox as unknown. The
list is now watched wherever it is. The files behind the status bar are also checked every few
seconds and whenever you come back to the window, so a missed change corrects itself.

**Salesforce's B2C tools follow a switch.** They read a `configs` list and use the entry marked
active, which a switch did not touch. Both places are now written together. The other spellings of
the address and code version are understood, and a leftover separate upload address no longer sends
those tools to the previous sandbox.

**You are told when your tools disagree.** If the file sends Prophet to one sandbox and Salesforce's
tools to another, the status bar shows both. Choosing a sandbox puts them all on it.

**Sandboxes already in `dw.json` can be added in one go.** Offered once per project, with a
checklist. They go to your personal list and their passwords to your keychain. Removing the plain
text copies from `dw.json` is a separate question.

**WebDAV keys have a place of their own.** A key works on one sandbox, and that sandbox then refuses
your password for uploads. Until now both were saved as "the password", so updating your password
everywhere could overwrite a key. They are now kept apart, and a password change never touches a
key. You are reminded before a key runs out.

**One page for passwords and keys.** The key in the picker's title bar opens a page that shows what
each sandbox uses. Update a password once for every sandbox that shares it, or replace the key for
one. The page never contains the passwords or keys themselves. It replaces the old update and forget
menus.

**The first switch to a sandbox asks how you sign in.** Use the password you already saved, type
another one, or paste a key.

**Typing part of a name and pressing Enter switches again.** The match was shown but not selected, so
Enter closed the list and nothing changed.

**A sandbox can have a separate upload address.** Only a few instances need one. Set it with the
pencil, or let a switch offer to remember the one in `dw.json`.

## 0.7.1

Where a sandbox list is saved, and what that means for the repository you are in.

**The docs say how to start over.** Your sandbox list is a plain file you own, so resetting it
is a file operation — empty it to `{ "sandboxes": [] }` or delete it. Worth writing down because
one detail is not guessable: emptying a list does not forget your stored passwords, which live
in the OS keychain and outlive any list that mentioned them.

**A project list offers to stay out of your source control.** A project list is meant to be
committed — that is what it is for. But the first person on a team to try this is left with an
untracked file in their changes until the team adopts it, which is a nuisance and an accidental
commit waiting to happen. So choosing **This project** for the first time asks one
more question in the same flow — not a notification afterwards, because a decision belongs
where you are already answering, and this product had already removed one corner toast for
being easy to miss. Keep it out of your changes, or leave it visible. The first names the file
it will write — a line in `.git/info/exclude`, which git keeps inside your own clone — because
agreeing to let something edit your repository is easier when you can see what it will touch.
`.gitignore` is left alone on purpose, since editing it would change a file the whole team
pulls. Asked only when the list is being created, and never again.

The exposure check also understands `.git/info/exclude` now, so a file hidden that way is no
longer reported as exposed.

**Two places to save a sandbox, not three.** A third row offered "somewhere else", which read
as a third destination and was not one: it *replaced* the personal location, so sandboxes
already saved there stopped appearing — still on disk, invisible, with nothing said, and in
every project rather than just the one you were in. Moving the personal list is a button on the
Personal row now, where it belongs, and it offers to take the sandboxes with it. Both rows show
the file they will write to, rather than leaving you to work out what "personal" means on this
machine.

**"Where should it be saved?" says what follows from each answer.** The rows named the two
places — Personal and This project — without saying what that meant, so the choice came down
to guesswork, and the wrong guess is the one that puts a new file in a team's repository. Each
row now says who will see it: every project on your machine and only you, or this project
alone, shared if you commit it. What happens about source control is the next question rather
than a clause in the row.

## 0.7.0

**Storefronts, as two facts kept apart.** A **site** belongs to the project: `RefArch` is
`RefArch` wherever the project is deployed, so the site list is declared once at the top of
`sandboxes.json` and works on every sandbox, resolved against that sandbox's own hostname. An
**alias** belongs to one instance: a domain answers on exactly one box, so where a sandbox is
reached through its own, that is set on the sandbox and always against a site the project
already has.

```json
{
  "sites": ["RefArch", { "site": "RefArchGlobal", "label": "EU storefront" }],
  "sandboxes": [
    {
      "id": "dev",
      "hostname": "abcd-001.dx.commercecloud.salesforce.com",
      "aliases": { "RefArch": "https://dev-shop.example.com" }
    },
    { "id": "qa", "hostname": "abcd-002.dx.commercecloud.salesforce.com" }
  ]
}
```

Opening RefArch on `dev` goes to the alias; on `qa`, and for RefArchGlobal everywhere, it
builds the standard path from that instance's hostname. Set an alias from **Storefront alias…**
on a row's `⋯` menu, as an optional step when adding a sandbox, or through the pencil; blank
the address to put that site back on the standard one. Storefronts can be named, and adding one
no longer asks you to confirm keeping it — choosing to add it was the decision.

**Adding a site or an alias never reflows the file around it.** Writing a field into a
compact `{ "id": "dev", … }` entry used to break it across nine lines of a committed
`sandboxes.json` — the third appearance of a trap this codebase had already fixed twice
elsewhere, and it affected `codeVersion` and `protected` too, not only the new alias map. Both
halves are spliced now, insert and replace, and the tests compare bytes rather than parsed
values.

**"No alias" is a row, not a gesture.** In the add-sandbox chain, Escape at the optional alias
step abandoned everything already answered — so the only way to say "this one has no alias"
threw away seven prompts. An alias whose site has since been removed from the project is also
reachable again, rather than sitting in the file where no screen could see it.

**Removing a site asks first, and says what it costs.** It writes to a file the whole team
pulls, and it strands any alias set against that site — so it now confirms, names the
sandboxes affected, and the list screen stays open so removing three sites is three keystrokes
rather than three trips through the status bar.

**Aliases are a list you work through, not one question.** A project with five sites and a
sandbox reached through its own domain needs an address against several of them, and a picker
that showed all five and then acted on one was a list pretending to be a question — you had to
walk back in four more times. Every site is a row now, carrying the address this sandbox
answers on, and choosing one edits it and returns to the list. **Done** ends it.

**An alias is accepted in the form Business Manager gives you.** BM lists them as bare hosts
under SEO → Aliases, so demanding `https://` meant a correction every time somebody pasted
one. `dev-shop.example.com` is now accepted and stored with the scheme, and the field shows
what it will save while you type rather than rewriting your input silently. A scheme or path
you type yourself is kept as entered.

**The first run is no longer the worst moment in the product.** Opening a project with a
`dw.json` and nothing saved used to show a question mark meaning "this may have been edited by
hand" — an accusation aimed at somebody who had never used the tool — then a picker that did
not contain the sandbox they were looking at, then a six-step form asking them to retype a
hostname the status bar was displaying. The picker now opens with **Save `abcd-001` to your
list**, which takes two questions because the address and username come from `dw.json`. The
question mark is reserved for a host genuinely missing from a list that exists.

**An address typed by hand can be kept.** Switching to an unsaved instance offers to save it
rather than leaving you to reopen the picker and type it again.

**The palette reaches everything.** *Open Storefront* and *Open Logs* were behind the `⋯` icon,
which renders only on a hovered row — so they were mouse-only and effectively invisible.

**The status bar announces itself to a screen reader.** Its two most important facts —
protected, and not-in-your-list — were carried entirely by icons, which read as nothing.

**Orange means one thing again.** A `dw.js` project used to colour the indicator permanently,
which is the loudest signal the product has, for something that is neither a risk nor about the
target. The colour belongs to protected instances alone.

**Clear Stored Password stopped claiming success when it did nothing**, and says so when
`dw.json` has no address, where it used to do nothing at all, silently.

**A broken sandbox list is reported once, briefly, with a way in.** It used to paste every
problem into one warning on every picker open, absolute paths and all, in a product whose
diagnostics report exists to strip exactly that.

**Smaller things:** the add-sandbox counter no longer promises six steps and asks seven; the
username step is skipped when `dw.json` already has one; empty lists offer to add a sandbox
rather than stating a fact; the picker stops printing each sandbox's hostname twice; a
malformed `dw.json` offers to open itself; a duplicate is refused while you can still correct
it; and the wording for the keychain, the protected flag and removal is one sentence each
rather than three.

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
