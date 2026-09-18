"""Public store-policy pages hosted on the same stable API origin as the app."""

from fastapi import APIRouter
from fastapi.responses import HTMLResponse

router = APIRouter(tags=["Legal"])


def page(title: str, body: str) -> HTMLResponse:
    return HTMLResponse(
        "<!doctype html><html lang='en'><head><meta charset='utf-8'>"
        "<meta name='viewport' content='width=device-width,initial-scale=1'>"
        f"<title>{title} | GeoFishing</title>"
        "<style>body{margin:0;background:#f4f7f5;color:#13241e;font:16px/1.6 system-ui,sans-serif}"
        "main{max-width:760px;margin:0 auto;padding:48px 24px 72px}h1,h2{line-height:1.2}"
        "h1{font-size:2.3rem}h2{margin-top:2rem}a{color:#0c513c}"
        ".eyebrow{color:#176b52;font-size:.78rem;font-weight:700;letter-spacing:.1em;text-transform:uppercase}"
        ".notice{padding:16px 18px;background:#e7f3ee;border-radius:12px}</style></head><body>"
        f"<main><p class='eyebrow'>GeoFishing Associacion</p>{body}</main></body></html>",
        headers={"Cache-Control": "public, max-age=3600"},
    )


@router.get("/privacy", response_class=HTMLResponse, include_in_schema=False)
async def privacy_policy() -> HTMLResponse:
    return page("Privacy policy", """
<h1>Privacy policy</h1>
<p><strong>Effective date: 18 September 2026.</strong> GeoFishing Associacion runs the GeoFishing
mobile app and the services that support it. This policy explains what we collect, why, who receives
it, and the choices available to you.</p>
<h2>Information we process</h2>
<ul><li><strong>Account and membership information:</strong> your display name, email address, password
hash, email-verification and membership status.</li><li><strong>Content you choose to add:</strong>
fishing trips, catches, notes, selected fishing locations, photos, videos, profile images, chat
messages, reactions, comments and attachments.</li><li><strong>Device and service information:</strong>
authentication-session identifiers, an app installation identifier and, if you opt in, a
push-notification token. We use request information such as IP address only to secure the service,
enforce rate limits and investigate abuse.</li><li><strong>Optional location:</strong> the app requests
foreground location only when you choose to save a fishing spot. You can deny permission and enter
a location manually.</li></ul>
<h2>How we use information</h2>
<p>We use it to create and secure your membership, show the shared association journal and chat,
deliver notifications you enable, operate the service, and prevent fraud, abuse and security incidents.
GeoFishing does not sell personal information, run behavioural advertising, or use third-party
advertising or analytics SDKs.</p>
<h2>Sharing and service providers</h2>
<p>Your journal profile and content are visible to active GeoFishing members as the app indicates.
We use hosting and storage providers such as Cloudflare to operate the service and Expo to deliver
push notifications. When you use map, place-search or weather suggestions, the relevant coordinates
or search query are sent directly from your device to OpenFreeMap/OpenStreetMap services, Photon or
Nominatim, and Open-Meteo. Their own privacy terms apply. We disclose information only when required
by law or to protect people, the service, or its rights.</p>
<h2>Retention and deletion</h2>
<p>We keep account and app content while your account is open. You can permanently delete your
account in the app at <strong>Settings → Delete account</strong>. This removes your account, profile,
trips, comments, reactions, chat messages, attachments, media, push registrations and active
sessions from the live service immediately. Storage cleanup retries automatically if a provider is
temporarily unavailable. Encrypted operational backups age out within 30 days. Information we must
keep by law or for a documented security incident may be retained only for that purpose.</p>
<h2>Your choices and rights</h2>
<p>You can edit your profile, control device permissions in your phone settings, mute chat alerts,
sign out, or delete your account. Depending on your location, you may have rights to access, correct,
delete, restrict, object to, or receive a copy of your information, and to complain to a data-protection
authority.</p>
<h2>Contact and changes</h2>
<p>For privacy questions, data requests, or help deleting an account you cannot access, contact
GeoFishing Associacion on <a href='https://wa.me/995595203820'>WhatsApp</a> and include the email
address associated with the account. We will post material policy changes here before they take effect.</p>
""")


@router.get("/account-deletion", response_class=HTMLResponse, include_in_schema=False)
async def account_deletion() -> HTMLResponse:
    return page("Account deletion", """
<h1>Delete your GeoFishing account</h1>
<p class='notice'><strong>Fastest option:</strong> sign in to GeoFishing, open
<strong>Settings → Delete account</strong>, enter your current password and confirm. Deletion is
permanent and completes immediately in the live service.</p>
<h2>What is deleted</h2>
<p>We erase your account, name and email, password hash, profile, membership data, trips, catches,
comments, reactions, chat messages, attachments, photos, videos, push registrations, sessions and
other data owned by your account. Messages and content from other members remain. A group you own is
transferred to its longest-standing remaining member where possible.</p>
<h2>If you cannot sign in</h2>
<p>Send an account-deletion request to GeoFishing Associacion on
<a href='https://wa.me/995595203820'>WhatsApp</a>, including the email address registered to the
account. We may ask for enough information to verify that you own it before deletion.</p>
<h2>Timing</h2>
<p>The live account and associated data are removed immediately after confirmation. Object-storage
deletion retries automatically if needed. Encrypted operational backups age out within 30 days;
information legally required or needed for a documented security incident may be retained only for
that limited purpose.</p><p>See the full <a href='/privacy'>Privacy policy</a>.</p>
""")


@router.get("/terms", response_class=HTMLResponse, include_in_schema=False)
async def terms_of_use() -> HTMLResponse:
    return page("Terms of use", """
<h1>Terms of use</h1>
<p><strong>Effective date: 18 September 2026.</strong> By using GeoFishing, you agree to these terms.
GeoFishing is a member community for recording fishing trips and communicating with other members.</p>
<h2>Your account and content</h2>
<p>Keep your password confidential and provide accurate account information. You are responsible for
the content you post and must have permission to share it. You retain ownership of your content;
you give GeoFishing the limited permission needed to host, display to active members, and operate it.</p>
<h2>Community rules</h2>
<p>Do not post unlawful, threatening, hateful, sexually explicit, deceptive, spammy, infringing or
otherwise harmful content. Do not harass others, impersonate people, compromise accounts, or misuse
the service. Respect fishing regulations, private property and the safety of people and wildlife.</p>
<h2>Moderation</h2>
<p>You can report chat content and block members in the app. We may remove content or suspend or end
an account that violates these rules or creates a safety or security risk. Use the in-app reporting
tools first for member content; for other support, contact us on
<a href='https://wa.me/995595203820'>WhatsApp</a>.</p>
<h2>Availability and changes</h2>
<p>The service is provided as available. We may change these terms or the service; material changes
will be posted here. You may stop using the service and delete your account at any time through
<a href='/account-deletion'>Account deletion</a>.</p>
<p>Read our <a href='/privacy'>Privacy policy</a> for how we process information.</p>
""")
