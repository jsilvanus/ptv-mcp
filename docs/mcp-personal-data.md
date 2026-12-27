# Personal data in the MCP tools

An AI client gets no names, email addresses or user ids of the
organisation's own people. PTV content itself (services, channels,
organisations and their published contact details) is public and is not
changed.

The web UI is not affected: people signed in there see real names.

## What a tool shows instead

| Was | Now |
| --- | --- |
| user id, name, email of a proposer, resolver, reviewer, commenter, campaign starter | a **member reference**, `member:7K3QXW2P`, or `self` for the signed-in user |
| email addresses and phone numbers in comments, sign-off comments, review notes and campaign names | `[email hidden]`, `[phone hidden]` |
| names and emails in error messages | member references |
| SQL and its parameters in a database error | a generic message |

There is no setting that turns real names on.

## Member references

- `member:` and 8 characters of Crockford base32, from
  `HMAC-SHA-256(key, tenant id : signed-in user id : member's user id)`. The key
  is derived from `JWT_SECRET`. Nothing is stored, so a reference never
  expires during a conversation, and it works through a gateway that opens a
  new MCP connection for every call.
- The same person has a **different reference for each signed-in user and
  organisation**. Two users' assistants cannot match their references.
- For one user, a reference stays the same between conversations. This is
  pseudonymisation, not anonymisation: a proposal's id, times and proposer
  already join two conversations of the same user.
- Changing `JWT_SECRET` changes every reference.
- A person who has left the organisation still has a reference in old proposals.

## Naming a reviewer

`ptv_request_review` and `ptv_review_assign` take a member reference or
`self`, never an email address, a name or a user id. Called without a reviewer
they list the possible ones, as references with roles, in reference order (an
order by name would give names away).

The user finds out who a reference is, or which reference a colleague has, in
the web UI: **Names in the AI assistant** on the *Proposal queue* and *Content
review* pages lists names beside the references of the signed-in user.

## Known limits

- A **name written inside a comment or note** is not recognised and reaches the
  AI. So does anything personal in a proposed PTV text; the content rules
  forbid personal names there, and the AI must see the text to check it.
- Phone numbers are recognised by shape: `+`, `00` or `0` first and 7 to 15
  digits. Others get through.
- What the user types into the chat is outside this server.

## For developers

- `src/mcp/people.ts` holds the references, the masking and the people-free
  forms of every result that names people. They are built field by field: a
  new field is not shown until it is added there.
- The functions behind the tools are shared with the web UI and return real
  names. A tool that returns a proposal, comment, reviewer, campaign or review
  item must pass it through the matching form in `src/mcp/people.ts`.
- `src/mcp/people.integration.test.ts` calls every tool that can name people
  and fails if a name, email address, phone number or user id gets through. A
  new tool must be added there, or to its list of tools that name nobody.
