# How the portal sends email

The portal sends every candidate email as **twinkle.verma@fieldassist.com** from
Microsoft 365. Two transports exist; Microsoft Graph is the one in use.

## Microsoft Graph (current)

An app registration in the FieldAssist tenant sends mail on the portal's behalf. No
mailbox password is stored anywhere.

| Variable | Value |
| --- | --- |
| `GRAPH_TENANT_ID` | Directory (tenant) ID of the app registration |
| `GRAPH_CLIENT_ID` | Application (client) ID of the app registration |
| `GRAPH_CLIENT_SECRET` | Client secret, saved as a Vercel Secret |
| `GRAPH_SENDER` | Optional mailbox to send as. Defaults to `twinkle.verma@fieldassist.com` |

When all three required values are present, Graph is used and SMTP is not tried at all.
If Graph is configured and a send fails, the send fails with one plain sentence. It is
never quietly retried over SMTP, because a silent fallback is how a broken sender hides
for weeks.

## What IT has to grant

- Microsoft Graph permission **Mail.Send**, type **Application**, with **admin consent
  granted**. Delegated would issue no usable token: a server send has no signed-in user.
- Application Mail.Send is tenant-wide unless IT scopes it. To limit it to her mailbox,
  add an application access policy for the app covering `twinkle.verma@fieldassist.com`.

## Reading a failure

The send error names the reason and the code IT will ask for:

| Code | Meaning |
| --- | --- |
| `AADSTS7000215` | Secret wrong, expired or rotated: put the current one in `GRAPH_CLIENT_SECRET` |
| `AADSTS7000222` | Secret expired: create a new one on the app registration |
| `AADSTS700016` | Client ID not found in that directory: check `GRAPH_CLIENT_ID` and `GRAPH_TENANT_ID` |
| `AADSTS90002` / `AADSTS900023` | Tenant ID does not exist |
| `AADSTS500011` / `AADSTS50001` | Microsoft Graph service principal missing from the tenant |
| HTTP 403 `ErrorAccessDenied` | Mail.Send Application permission or admin consent missing, or an application access policy excludes the sender mailbox |
| HTTP 404 `ErrorInvalidUser` | The sender mailbox is not in the tenant: check `GRAPH_SENDER` |

## Checking it without sending mail

`GET /api/emails/verify-smtp` requests a Graph token and reports whether Microsoft
accepted the app credentials. It sends nothing. With Graph configured, the HR panel's
test-send button is the end-to-end check: it sends one mail to an address you choose and
shows the provider, or the plain failure reason.

## SMTP (fallback only)

SMTP is used only when the three Graph values are absent. `SMTP_HOST`, `SMTP_PORT`,
`SMTP_USER` and `SMTP_PASS` keep working exactly as before. The tenant currently refuses
authenticated SMTP for this mailbox, which is why Graph exists.


Last deployed: 23 December 2026, Production rebuild to pick up the current `GRAPH_CLIENT_SECRET`.
