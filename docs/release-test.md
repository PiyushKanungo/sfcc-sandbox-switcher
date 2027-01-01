# Release test

The automated tests use a stand-in for VS Code and for Prophet. This is what has to be checked by
hand, or by an AI tool, with the real ones before a big release.

## Rules

- Use two sandboxes that you may overwrite: **A** and **B**. Never upload to a shared one.
- Upload only to **B**. After every upload test, check that nothing on **A** changed.
- Never type a wrong password with a real username. A few failed tries lock the account. For a failed
  sign-in, use a made-up username.
- Work in a separate VS Code window and a copy of the project. Put everything back at the end.
- Leave out real addresses, usernames, passwords, keys and people's names from the report.

For every test, write down what you did, what you expected, what happened, and **PASS**, **FAIL** or
**NOT TESTED** with the reason. For a failure, add the lines from Prophet's output.

## 1. First use

1. Update from the previous version. Saved sandboxes, passwords and keys are still there.
2. Open a project with only a `dw.json`. The status bar shows its sandbox. Save it to a list.
3. Add a second sandbox, once to the personal list and once to the project list.
4. Open a folder with no `dw.json`, one with a broken `dw.json`, and one with a `dw.js`. Every
   command gives a clear answer.

## 2. Switching

1. Switch A → B → A ten times. After each one, the address, username, password or key, and code
   version in `dw.json` all belong to the same sandbox, and nothing else in the file has changed.
2. Switch by typing an address that is not in the list.
3. Close each question with Escape. `dw.json` stays as it was.
4. Switch to a protected sandbox. It asks first.
5. Switch while `dw.json` is read-only. You are told, and nothing changes.

## 3. Usernames

1. Give A and B different usernames, and leave both out of the project list. The first switch to B asks
   who signs in and suggests A's username. Enter B's.
2. Go to A and back to B. It does not ask again, and each has its own username. Do it again after
   reloading the window.
3. The project list still has no username in it.
4. Change B's username with **Edit**. The new one is used, and the project list still has none.

## 4. Passwords and keys

1. Save a password for A and a WebDAV key for B. Each is still used after switching both ways.
2. Replace the key on the **Passwords and Keys** page while on B. `dw.json` has the new one.
3. Forget one. The next switch there asks for it.

## 5. Changing `dw.json` by hand

1. Change the code version, username, upload address and password, one at a time. Try **Save** and
   **Use temporarily** for each.
2. Change the address to a saved sandbox, and to one that is not saved.
3. Check out another branch that has a different `dw.json`, if the project tracks one.
4. Change only the username, choose **Use temporarily**, and switch away. Nothing is asked about the
   password.
5. Change the password while Prophet uploads. Uploads stop, and you are offered to start them.

## 6. Prophet, started with the button

1. Switch to B while Prophet uploads. Uploads stop first. Choose **Start uploading**.
2. The status bar says **Wait before saving**, then **Ready: saves now upload**. A save after that reaches
   B.
3. Save a file while it says to wait. The warning names the file and its cartridge.
4. Change the code version, and press the button at once. Prophet starts on the new version.
5. On B with Prophet uploading, switch to A and back to B, and press the button at once. Prophet's output
   names only B after **Starting...**, never A. Do it three times, once with the computer very busy.

## 7. Prophet, started by itself

1. Set Prophet to upload, and open the project. The same **Wait** and **Ready** messages appear.
2. Do it again and save a file during the first upload. The warning names it.
3. Open the project with uploads turned off. There are no messages about uploads.
4. Then run Prophet's **Enable Upload** command and save a cartridge file at once. The **Wait** and
   **Ready** messages appear, and the warning names the file.

## 8. Prophet, when it cannot upload

1. Let only its first connection fail. The status bar says that it is trying again, and later **Ready**.
   There is no warning.
2. Use a made-up address. After Prophet has stopped trying, about 20 seconds, you are told that it could
   not connect.
3. Use a code version that does not exist. You are told so, and it is not created.
4. Use a made-up username. You are told that the sign-in was not accepted.
5. Cut the connection partway through the first upload. You are told that not everything was uploaded.

## 9. AI tools

1. `sandbox status` and `sandbox switch` work from Claude Code, or another tool that is connected.
2. A switch to a protected sandbox needs a click. Try **Cancel**, and try not answering.
   After it gives up, a switch to another sandbox works while the question is still open.
3. A sandbox without a saved password is refused with a reason.
4. With VS Code closed, the command says so.

## 10. Everything else

1. Every menu closes when you click outside it.
2. Business Manager, logs and the storefront open for the right sandbox.
3. **Show Diagnostics** has no address, username, code version, password, key or folder name in it.
4. Salesforce's B2C tools, if installed, use the same sandbox as the status bar.
5. Two windows on the same project agree after a switch in one of them.
