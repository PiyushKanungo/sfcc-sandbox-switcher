# Changelog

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
