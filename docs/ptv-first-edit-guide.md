# First edit in PTV: a guide for Juha

This guide is for the first real change to PTV content through ptv-mcp. It is written in plain language. It contains no keys, passwords or tokens. Keep it that way when you edit it.

## Short version

1. Set up the PTV v11 API user in the web app, on the PTV connections page.
2. Check that the connection shows "Read & write". If it shows only "Read", the key cannot write.
3. Approve and publish in the web app, not from the AI. Publishing to PTV is always a person's step.
4. If the key works only in production and not in the test environment, make one small harmless edit first, check it yourself, then publish.

## 1. Set up the v11 API user (web)

- Open the web app and sign in with Tunnus. The decision is that PTV sign-in is Tunnus only (no password sign-in). Check that this is what the app does before you rely on it.
- Go to **PTV connections**.
- Open the **PTV v11 API user** form for the environment you need (test first).
- Enter the API user's login. The form checks the credentials against PTV before it saves them. Use the password only in that form, never in chat, email or a document.
- After saving, the connection shows one of two states:
  - **Read & write**: the user can change content.
  - **Read**: the user can only read. Fix the rights in PTV, then save the form again.

## 2. Check the environment

- Use the **test** environment first. Its API base is the PTV test server, not the production one.
- Run one read (for example, look up the parish organisation). If it works, the login is correct.
- Only then move on to a write.

## 3. Make the first edit

- Ask the AI to draft the change. It creates a proposal. Nothing is sent to PTV at that point.
- Open the proposal on the web. Read the full diff: every field and every language. Check that no personal names are in the text.
- A reviewer, if the proposal needs one, approves it on the web. A person with the right role approves it. The AI does not approve.
- Publish on the web. The AI must not call the publish step unless you have seen the full diff and asked it to.

## 4. If the key works only in production

Sometimes the write key works in production but not in the test environment. Then:

1. Pick one small, harmless edit that changes nothing of substance. For example, add a trailing space to a description, or change a stable note, and change it back later.
2. Ask the AI to draft exactly that edit as a proposal.
3. Read the full diff yourself on the web. Check the target is the right organisation and service.
4. Publish that one edit and look at it in PTV.
5. Confirm it is visible and correct. Then do the real change in its own proposal.

Do not use this fallback for a change that matters. Its purpose is only to prove that the key can write.

## Things that are not verified yet

- Organisation drafts: PTV v11 cannot read an organisation's draft. ptv-mcp says so in the result of every v11 organisation write. Do not assume that the change was built on a draft.
- Publishing status: when PTV does not return a status, ptv-mcp shows it as "Unknown". It does not guess "Published".

## If something goes wrong

- A write is refused with a rights error: check the connection shows "Read & write" in the environment you use.
- A proposal cannot be approved: check that every required reviewer is still a member with the approver role. A reviewer who was removed or demoted no longer blocks approval; their request is dropped.
- Stop and ask before you retry any write that failed in the middle. A partial write is reported, but check PTV yourself first.
