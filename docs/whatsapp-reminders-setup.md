# WhatsApp reminders: what has to exist before one can send

The code is built and switched off. This is everything that has to happen outside the
code before it can send a single message, in the order it has to happen.

Nothing here costs money until the third step, and nothing sends to a candidate until the
switch in Portal Settings is turned on.

---

## 1. A Meta business portfolio and a WhatsApp Business account

WhatsApp will not let a business message someone who has not messaged it first unless the
message is an approved template, sent from a business number. That needs, all under one
Meta business portfolio:

- **The business portfolio**, verified as FieldAssist (Meta Business Settings -> Business
  info -> Verification). A new portfolio can message 250 different numbers in a rolling 24
  hours; verification and good quality raise that to 2,000 and beyond. 250 a day is far
  more than a pre-onboarding run needs.
- **A WhatsApp Business account (Messaging account)**, which holds the templates and the
  billing.
- **A business phone number** that is not already on WhatsApp, or a number whose WhatsApp
  account is deleted first. A company SIM or a virtual number works. This is the number
  candidates will see, with a display name such as "FieldAssist HR".
- **A payment method** on the Messaging account. Without one, only the free test number
  works.

Who does this: whoever owns FieldAssist's Meta Business account, most likely IT or
Marketing, because the portfolio is shared with any existing Facebook page or ad account.

## 2. Three approved message templates

Templates are submitted in WhatsApp Manager (or with the API) and reviewed by Meta.
Utility templates usually clear in minutes; a rejected one can be edited and resubmitted.
Meta decides the category, and a reminder that reads promotional is charged as marketing
(about 7.5x the utility rate in India), so keep them factual.

Submit these three, category **Utility**, language **English (India) / en** (or plain
`en`, matching `WHATSAPP_TEMPLATE_LANGUAGE`), with a sample value for each variable:

**`preonboarding_countdown`** (10, 7 and 5 days to go)

```
Hi {{1}}, {{2}} days to go until you join FieldAssist on {{3}}. Your pre-onboarding form takes about 10 minutes, and finishing it early keeps your first day light.
```

Sample values: `Rahul`, `10`, `14 January 2027`

**`preonboarding_form_reminder`** (while the form is still open)

```
Hi {{1}}, your pre-onboarding form is still open and you join on {{2}}. Please finish it here: {{3}}. Reply to this message if something is unclear.
```

Sample values: `Rahul`, `14 January 2027`, `https://fieldassist-preonboarding-field-assist-hr.vercel.app/?code=FA-ABCD1234`

**`preonboarding_details`** (the last working day before joining)

```
Hi {{1}}, see you tomorrow. Please report at {{2}} to {{3}}. Carry a photo ID; your laptop and welcome kit will be ready.
```

Sample values: `Rahul`, `10:00 AM`, `Plot No. 12, Sector 44, Gurugram, Haryana 122003`

If a name is different in WhatsApp Manager, set `WHATSAPP_TEMPLATE_COUNTDOWN`,
`WHATSAPP_TEMPLATE_REMINDER` or `WHATSAPP_TEMPLATE_DETAILS` in Vercel to match. No code
change is needed.

## 3. The sender credentials, into Vercel

In the Meta app that owns the WhatsApp Business account, take the **phone number ID** and
a **permanent access token** (a system user token, not the 24-hour one from the test
screen), then set in Vercel -> Settings -> Environment Variables, Production:

```
WHATSAPP_PROVIDER=meta
WHATSAPP_PHONE_NUMBER_ID=<the phone number ID, a number, not the phone number>
WHATSAPP_ACCESS_TOKEN=<the permanent token>
WHATSAPP_TEMPLATE_LANGUAGE=en
```

Redeploy. The token is a password: put it in Vercel only, never in the repo, and treat
any copy pasted into a chat as compromised.

## 4. Turn the switch on, in the portal

Portal Settings -> WhatsApp -> "Send WhatsApp reminders". Until this is on, the daily run
logs `WhatsApp reminders are switched off in Portal Settings` and sends nothing, even with
perfect credentials.

Send one message to your own number first. The candidate card shows a "Send" button per
stage for exactly this; a failure there shows Meta's own reason (bad number, template not
approved, token expired) rather than a silent miss.

---

## What it costs

Meta charges per delivered message, in rupees, before GST. India rates effective 1 October
2026:

| Category | Per delivered message |
| --- | --- |
| Utility (what these should be) | Rs 0.1150 |
| Marketing (if Meta re-categorises a reminder) | Rs 0.8631 |

A candidate gets at most 7 messages across the whole run (10, 7, 5 days, up to three form
reminders, and the details message), so the cost is under Rs 1 per candidate on utility
rates, or about Rs 6 per candidate if every message were charged as marketing. At 50
candidates a month that is tens of rupees, not thousands. GST at 18% is added, and a
provider in the middle may add its own fee, which is why the direct Cloud API route is
cheaper than a reseller.

Unchanged by any of this: email reminders keep going out exactly as they do today.

## Opt-in

Meta requires that the person agreed to receive messages from the business. For
candidates, the phone number given on the application or the onboarding form is that
agreement; keep it with the candidate record. Do not import numbers from anywhere else,
and honour a candidate who asks to stop.
